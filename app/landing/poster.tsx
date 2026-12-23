import type { ReactNode } from "react";

/** The page is a wall of posters, two abreast. What is in them lines up with the header and footer. */
export const POSTER = "group flex min-w-0 flex-col px-4 tablet:px-6 desktop:px-8";
export const INNER = "w-full desktop:max-w-144 tablet:group-odd:ml-auto";

type Props = { club: string; title: string; text: string; children: ReactNode };

/** One thing Usuals does, in one club's colors. The picture says nothing that the text doesn't. */
export const Poster = ({ club, title, text, children }: Props) => (
  <section data-club={club} className={`${POSTER} bg-club pt-12 text-on-club desktop:pt-20`}>
    <div className={`${INNER} flex flex-1 flex-col gap-10 desktop:gap-14`}>
      <div className="flex flex-col gap-3 desktop:gap-4">
        <h2 className="max-w-110 font-display text-display-lg leading-(--leading-heading) text-balance desktop:text-display-xl desktop:leading-(--leading-heading)">
          {title}
        </h2>
        <p className="max-w-100 text-base text-pretty text-on-club-muted">{text}</p>
      </div>
      <div aria-hidden className="mt-auto flex flex-col">
        {children}
      </div>
    </div>
  </section>
);
