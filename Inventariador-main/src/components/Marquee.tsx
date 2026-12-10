import React, { useLayoutEffect, useRef, useState } from 'react';

interface MarqueeProps {
  children: React.ReactNode;
  /** Velocidade em píxeis por segundo (constante, independente do comprimento). */
  speed?: number;
  className?: string;
}

/**
 * Texto em marquee contínuo (direita → esquerda), estilo painel de LED.
 *
 * O texto SÓ rola quando não cabe no contentor. Quando cabe — «TODAS AS
 * LOCALIDADES», um endereço curto — fica parado numa única cópia: antes o
 * componente repetia sempre o conteúdo para encher a linha, e o cabeçalho
 * mostrava o mesmo texto três vezes.
 *
 * Quando não cabe, o conteúdo é repetido o número de vezes necessário para
 * cobrir o contentor e a animação desloca exatamente uma cópia, pelo que o
 * ciclo é contínuo em qualquer largura de ecrã. A duração é calculada pela
 * largura medida, para que a velocidade de leitura seja sempre a mesma.
 *
 * Com `prefers-reduced-motion` a animação para (o texto fica legível).
 */
const Marquee: React.FC<MarqueeProps> = ({ children, speed = 45, className = '' }) => {
  const trackRef = useRef<HTMLDivElement>(null);
  // Arranca estático: um texto curto nunca chega a ser duplicado (nem por um
  // fotograma) e o cabeçalho não pisca com cópias antes da medição.
  const [layout, setLayout] = useState({ copies: 1, duration: 0, animate: false });

  useLayoutEffect(() => {
    const track = trackRef.current;
    const container = track?.parentElement;
    const firstCopy = track?.firstElementChild as HTMLElement | null | undefined;
    if (!track || !container || !firstCopy) return;

    const measure = () => {
      const copyWidth = firstCopy.offsetWidth;
      const containerWidth = container.clientWidth;
      if (!copyWidth || !containerWidth) return;

      // Cabe na linha: uma cópia, parada. Nada de repetições nem de camadas
      // animadas por cima das barras vizinhas.
      if (copyWidth <= containerWidth) {
        setLayout({ copies: 1, duration: 0, animate: false });
        return;
      }

      const copies = Math.max(2, Math.ceil(containerWidth / copyWidth) + 1);
      setLayout({ copies, duration: Math.max(8, copyWidth / speed), animate: true });
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    observer.observe(firstCopy);
    return () => observer.disconnect();
  }, [speed]);

  return (
    <div className={`overflow-hidden ${className}`}>
      <div
        ref={trackRef}
        className={layout.animate ? 'marquee-track' : 'flex w-full'}
        style={
          layout.animate
            ? {
                animationDuration: `${layout.duration}s`,
                ['--marquee-shift' as string]: `-${100 / layout.copies}%`,
              }
            : undefined
        }
      >
        {Array.from({ length: layout.copies }).map((_, index) => (
          <span
            key={index}
            className={`shrink-0 ${layout.animate ? 'pr-10' : 'min-w-0 truncate'}`}
            aria-hidden={index > 0 ? true : undefined}
          >
            {children}
          </span>
        ))}
      </div>
    </div>
  );
};

export default Marquee;
