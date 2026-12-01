package com.gbr.kardek;

import android.content.Intent;
import android.content.IntentFilter;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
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

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        this.bridge.getWebView().addJavascriptInterface(new ThermalModule(), BRIDGE_NAME);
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
}
