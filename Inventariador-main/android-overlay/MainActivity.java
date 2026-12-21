package com.gbr.kardek;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.location.GnssStatus;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.webkit.JavascriptInterface;

import com.getcapacitor.BridgeActivity;

import org.json.JSONObject;

/**
 * Casco Android do GBR KARDEK.
 *
 * O casco que o `npx cap add android` gera é uma classe vazia e NÃO expõe
 * `window.ThermalModule`. Sem esta classe, `telemetryService.getDeviceMetrics()`
 * caía sempre no fallback simulado (35–42 °C) e a regra dos 48 °C era inerte em
 * todo o APK. O build (`.github/workflows/android-build.yml`) copia este ficheiro
 * por cima do `MainActivity.java` gerado e falha se a ponte não ficar lá.
 *
 * Contrato com o JS (`src/services/telemetryService.ts`):
 *   window.ThermalModule.getDeviceMetrics() -> String JSON
 *   {"temp": 41.3, "battery": 77, "source": "battery", "thermalStatus": "light"}
 *
 * `temp` é a temperatura da BATERIA em °C (o sensor que o Android expõe sem
 * root); não é a junção do SoC, que só existe por vendor. É por isso que o
 * limiar dos 48 °C passa a ser medido — e é o primeiro degrau que os dados de
 * campo vão ter de confirmar.
 *
 * A interface corre na thread JavaBridge, por isso o `registerReceiver(null, …)`
 * do intent pegajoso da bateria é seguro aqui (não bloqueia a UI).
 */
public class MainActivity extends BridgeActivity {

    /** Nome da ponte no objecto `window`: o mesmo que o JS já procurava. */
    static final String BRIDGE_NAME = "ThermalModule";

    /** Ponte do GPS de satélite puro (`src/utils/gpsSatelite.ts`). */
    static final String BRIDGE_GPS = "GpsSateliteModule";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        this.bridge.getWebView().addJavascriptInterface(new ThermalModule(), BRIDGE_NAME);
        this.bridge.getWebView().addJavascriptInterface(new GpsSateliteModule(), BRIDGE_GPS);
    }

    /** Superfície que o JS lê. Devolve sempre JSON, nunca lança para o WebView. */
    public class ThermalModule {

        @JavascriptInterface
        public String getDeviceMetrics() {
            JSONObject metrics = new JSONObject();
            try {
                Intent bateria = registerReceiver(
                        null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));

                Double temp = temperaturaDaBateria(bateria);
                if (temp == null) {
                    // Sem leitura real: o JS trata como indisponível e NÃO grava
                    // temperatura na nuvem. `source` diz o que aconteceu.
                    metrics.put("temp", JSONObject.NULL);
                    metrics.put("source", "unavailable");
                } else {
                    metrics.put("temp", temp);
                    metrics.put("source", "battery");
                }
                metrics.put("battery", nivelDaBateria(bateria));
                metrics.put("thermalStatus", estadoTermico());
            } catch (Exception e) {
                try {
                    metrics.put("temp", JSONObject.NULL);
                    metrics.put("battery", 100);
                    metrics.put("source", "unavailable");
                    metrics.put("thermalStatus", "unknown");
                } catch (Exception ignorado) {
                    return "{\"temp\":null,\"source\":\"unavailable\",\"thermalStatus\":\"unknown\"}";
                }
            }
            return metrics.toString();
        }

        /** `EXTRA_TEMPERATURE` vem em décimos de °C; null quando o sensor não responde. */
        private Double temperaturaDaBateria(Intent bateria) {
            if (bateria == null) return null;
            int decimos = bateria.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, Integer.MIN_VALUE);
            if (decimos == Integer.MIN_VALUE || decimos <= 0) return null;
            return Math.round((decimos / 10.0) * 10.0) / 10.0;
        }

        private int nivelDaBateria(Intent bateria) {
            if (bateria == null) return 100;
            int nivel = bateria.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
            int escala = bateria.getIntExtra(BatteryManager.EXTRA_SCALE, -1);
            if (nivel < 0 || escala <= 0) return 100;
            return Math.round((nivel * 100f) / escala);
        }

        /**
         * Estado térmico do sistema (API 29+). Diz mais do que a bateria sobre o
         * throttling do aparelho — fica no payload para a 7b poder cruzar o
         * degrau de fps com o estado em que ele foi medido.
         */
        private String estadoTermico() {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return "unknown";
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            if (pm == null) return "unknown";
            switch (pm.getCurrentThermalStatus()) {
                case PowerManager.THERMAL_STATUS_NONE: return "none";
                case PowerManager.THERMAL_STATUS_LIGHT: return "light";
                case PowerManager.THERMAL_STATUS_MODERATE: return "moderate";
                case PowerManager.THERMAL_STATUS_SEVERE: return "severe";
                case PowerManager.THERMAL_STATUS_CRITICAL: return "critical";
                case PowerManager.THERMAL_STATUS_EMERGENCY: return "emergency";
                case PowerManager.THERMAL_STATUS_SHUTDOWN: return "shutdown";
                default: return "unknown";
            }
        }
    }

    /**
     * GPS DE SATÉLITE PURO — ponte `window.GpsSateliteModule`
     * ============================================================================
     * O plugin `@capacitor/geolocation` pede a posição ao
     * `FusedLocationProvider` do Google com prioridade alta. Esse serviço mistura
     * satélite, Wi-Fi e antena de telemóvel: com dados ligados o telemóvel aceita
     * um ponto de Wi-Fi (rápido e barato) e o pino cai dezenas de metros. Em modo
     * avião não há rede, e é por isso que as leituras de campo ficaram boas.
     *
     * Esta ponte escuta SÓ o `LocationManager.GPS_PROVIDER` — posições que o
     * receptor calculou de satélites. Com Wi-Fi e dados ligados continua a ser
     * satélite puro. Não substitui o plugin: quando a ponte existe, o JS lê-a
     * primeiro e só cai no plugin se ela não der um ponto fresco.
     *
     * Contrato com o JS (`src/utils/gpsSatelite.ts`):
     *   window.GpsSateliteModule.iniciar()  -> {"ok":true} | {"ok":false,"erro":"…"}
     *   window.GpsSateliteModule.ultima()   -> {"ok":true,"lat":…,"lng":…,
     *                                          "accuracy":…,"altitude":…|null,
     *                                          "em":…,"satelites":…,"provider":"gps"}
     *   window.GpsSateliteModule.parar()    -> void
     *
     * `em` é o relógio do sistema em ms no momento da leitura; o JS compara-o com
     * o início do pedido para recusar uma leitura velha.
     *
     * A escuta desliga-se sozinha 60 s depois do último pedido: um GPS ligado o
     * dia inteiro gasta bateria sem servir para nada.
     */
    public class GpsSateliteModule {

        private static final long ESCUTA_MINIMA_MS = 1000L;
        private static final long DESLIGAR_SEM_PEDIDOS_MS = 60000L;

        private final LocationManager gerente;
        private final Handler principal = new Handler(Looper.getMainLooper());
        private final Runnable desligar = new Runnable() {
            @Override
            public void run() {
                parar();
            }
        };

        private volatile Location ultimaLeitura;
        private volatile long ultimaEm;
        private volatile int satelitesUsados = -1;
        private boolean aOuvir;
        private GnssStatus.Callback callbackGnss;

        private final LocationListener escuta = new LocationListener() {
            @Override
            public void onLocationChanged(Location localizacao) {
                if (localizacao == null) return;
                // A mesma escuta pode receber pontos de outros fornecedores em
                // alguns aparelhos: só entra o que veio do GPS.
                if (!LocationManager.GPS_PROVIDER.equals(localizacao.getProvider())) return;
                ultimaLeitura = localizacao;
                ultimaEm = System.currentTimeMillis();
            }
        };

        GpsSateliteModule() {
            gerente = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        }

        /** Abre a escuta do satélite e diz se ficou a ouvir. Idempotente. */
        @JavascriptInterface
        public synchronized String iniciar() {
            JSONObject resposta = new JSONObject();
            try {
                if (!temPermissao()) {
                    resposta.put("ok", false);
                    resposta.put("erro", "sem_permissao");
                    return resposta.toString();
                }
                if (gerente == null || !gerente.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                    resposta.put("ok", false);
                    resposta.put("erro", "gps_desligado");
                    return resposta.toString();
                }
                if (!aOuvir) {
                    // Com Looper, porque o método corre na thread da ponte, que
                    // não tem um: sem ele o requestLocationUpdates lança.
                    gerente.requestLocationUpdates(
                            LocationManager.GPS_PROVIDER,
                            ESCUTA_MINIMA_MS,
                            0f,
                            escuta,
                            Looper.getMainLooper());
                    aOuvir = true;
                }
                registarSatelites();
                resposta.put("ok", true);
            } catch (SecurityException semPermissao) {
                resposta = new JSONObject();
                try {
                    resposta.put("ok", false);
                    resposta.put("erro", "sem_permissao");
                } catch (Exception ignorado) {
                    return "{\"ok\":false,\"erro\":\"sem_permissao\"}";
                }
            } catch (Exception falha) {
                resposta = new JSONObject();
                try {
                    resposta.put("ok", false);
                    resposta.put("erro", "indisponivel");
                } catch (Exception ignorado) {
                    return "{\"ok\":false,\"erro\":\"indisponivel\"}";
                }
            }
            return resposta.toString();
        }

        /** Última posição de satélite. `ok:false` enquanto não houver nenhuma. */
        @JavascriptInterface
        public synchronized String ultima() {
            Location leitura = ultimaLeitura;
            JSONObject resposta = new JSONObject();
            if (leitura == null) {
                try {
                    resposta.put("ok", false);
                } catch (Exception ignorado) {
                    return "{\"ok\":false}";
                }
                return resposta.toString();
            }
            try {
                resposta.put("ok", true);
                resposta.put("lat", leitura.getLatitude());
                resposta.put("lng", leitura.getLongitude());
                resposta.put("accuracy", leitura.hasAccuracy() ? leitura.getAccuracy() : -1);
                resposta.put("altitude", leitura.hasAltitude() ? leitura.getAltitude() : JSONObject.NULL);
                resposta.put("em", ultimaEm);
                resposta.put("satelites", satelitesUsados);
                resposta.put("provider", "gps");
            } catch (Exception falha) {
                return "{\"ok\":false}";
            }
            pedirDesligarMaisTarde();
            return resposta.toString();
        }

        /** Fecha a escuta do satélite. */
        @JavascriptInterface
        public synchronized void parar() {
            if (aOuvir) {
                try {
                    gerente.removeUpdates(escuta);
                } catch (Exception ignorado) {
                    // Sem escuta registada não há nada a remover.
                }
                aOuvir = false;
            }
        }

        /** Quantos satélites entram no fix. -1 quando o aparelho não informa. */
        private void registarSatelites() {
            if (callbackGnss != null || Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return;
            try {
                callbackGnss = new GnssStatus.Callback() {
                    @Override
                    public void onSatelliteStatusChanged(GnssStatus estado) {
                        if (estado == null) return;
                        int usados = 0;
                        for (int i = 0; i < estado.getSatelliteCount(); i++) {
                            if (estado.usedInFix(i)) usados++;
                        }
                        satelitesUsados = usados;
                    }
                };
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    gerente.registerGnssStatusCallback(getMainExecutor(), callbackGnss);
                } else {
                    gerente.registerGnssStatusCallback(callbackGnss, principal);
                }
            } catch (Exception semSuporte) {
                callbackGnss = null;
            }
        }

        private boolean temPermissao() {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
            return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)
                    == PackageManager.PERMISSION_GRANTED;
        }

        /** 60 s sem ninguém pedir: a escuta fecha-se sozinha. */
        private void pedirDesligarMaisTarde() {
            principal.removeCallbacks(desligar);
            principal.postDelayed(desligar, DESLIGAR_SEM_PEDIDOS_MS);
        }
    }
}
