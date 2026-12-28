import { useEffect, useState } from 'react';
import {
  type CarouselApi,
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
} from '@/components/ui/carousel';

export type Slide = { alt: string } & (
  | { html: string }
  | { src: string; poster?: string }
);

export function BlogFigure({ slide }: { slide: Slide }) {
  return (
    <figure>
      {'src' in slide ? (
        <div>
          <video
            src={slide.src}
            poster={slide.poster}
            aria-label={slide.alt || 'Video'}
            controls
            playsInline
            preload="none"
          />
        </div>
      ) : (
        <div dangerouslySetInnerHTML={{ __html: slide.html }} />
      )}
      {slide.alt && <figcaption>{slide.alt}</figcaption>}
    </figure>
  );
}

export function BlogCarousel({
  slides,
  position,
}: {
  slides: Slide[];
  position: number;
}) {
  const [api, setApi] = useState<CarouselApi>();
  useEffect(() => {
    if (!api) return;
    const key = `blog-slide:${location.pathname}:${position}`;
    const index = Number(sessionStorage.getItem(key));
    if (Number.isInteger(index) && index > 0 && index < slides.length)
      api.scrollTo(index, true);
    function onSelect(carousel: NonNullable<CarouselApi>) {
      sessionStorage.setItem(key, String(carousel.selectedScrollSnap()));
      carousel
        .slideNodes()
        [carousel.previousScrollSnap()]?.querySelector('video')
        ?.pause();
    }
    api.on('select', onSelect);
    return () => {
      api.off('select', onSelect);
    };
  }, [api, position, slides.length]);

  return (
    <Carousel
      setApi={setApi}
      aria-label="Media"
      tabIndex={0}
      opts={{
        loop: true,
        duration: 15,
        breakpoints: { '(prefers-reduced-motion: reduce)': { duration: 0 } },
      }}
    >
      <CarouselContent>
        {slides.map((slide, index) => (
          <CarouselItem
            key={index}
            aria-label={`${index + 1} of ${slides.length}`}
          >
            <BlogFigure slide={slide} />
          </CarouselItem>
        ))}
      </CarouselContent>
      <CarouselPrevious />
      <CarouselNext />
    </Carousel>
  );
}
