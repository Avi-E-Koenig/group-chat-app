import { X } from "lucide-react";
import { type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";
import { MAX_DESCRIPTION, MAX_PHOTOS } from "@/lib/domain/photo";
import type { NewPhoto } from "@/lib/source/photos";
import { preparePhoto } from "./prepare-photo";

type Chosen = {
  key: string;
  name: string;
  /** Null while it is being made ready. */
  photo: Omit<NewPhoto, "key"> | null;
  url?: string;
  description: string;
};

/**
 * The photos in the message field. `form` is what they can be pasted into, and the conversation around it takes drops.
 * `onChange` is for what they change themselves, not for a photo that has become ready.
 */
export function useChosenPhotos(isOn: boolean, form: RefObject<HTMLFormElement | null>, onChange: () => void) {
  const [chosen, setChosen] = useState<Chosen[]>([]);
  const [problem, setProblem] = useState("");
  const [isOver, setIsOver] = useState(false);
  /** The same, for what happens between two renders. */
  const current = useRef<Chosen[]>([]);
  /** One after the other: a phone hasn't the memory for four large ones at once. */
  const queue = useRef(Promise.resolve());

  function update(next: Chosen[]) {
    current.current = next;
    setChosen(next);
  }
  const change = (key: string, changes: Partial<Chosen>) =>
    update(current.current.map((item) => (item.key === key ? { ...item, ...changes } : item)));

  function add(files: File[]) {
    onChange();
    const room = MAX_PHOTOS - current.current.length;
    setProblem(files.length > room ? `A message can have up to ${MAX_PHOTOS} photos.` : "");
    const added = files.slice(0, room).map((file) => ({ file, key: crypto.randomUUID() }));
    update([
      ...current.current,
      ...added.map(({ file, key }) => ({ key, name: file.name, photo: null, description: "" })),
    ]);
    for (const { file, key } of added) {
      queue.current = queue.current.then(async () => {
        const isThere = () => current.current.some((item) => item.key === key);
        if (!isThere()) return;
        const photo = await preparePhoto(file).catch(() => ({ problem: "couldn’t be opened." }));
        if (!isThere()) return;
        if ("problem" in photo) {
          setProblem(`${file.name || "The photo"} ${photo.problem}`);
          return update(current.current.filter((item) => item.key !== key));
        }
        change(key, { photo, url: URL.createObjectURL(photo.preview) });
      });
    }
  }

  function clear(items: Chosen[]) {
    for (const { url } of items) if (url) URL.revokeObjectURL(url);
    update(current.current.filter((item) => !items.includes(item)));
  }
  useEffect(
    () => () => {
      for (const { url } of current.current) if (url) URL.revokeObjectURL(url);
      current.current = [];
    },
    [],
  );

  const onAdd = useEffectEvent(add);
  useEffect(() => {
    const area = form.current?.closest("section");
    if (!isOn || !area) return;
    const done = new AbortController();
    const hasFiles = ({ dataTransfer }: DragEvent) => dataTransfer?.types.includes("Files") ?? false;
    const isInside = ({ target }: DragEvent) => area.contains(target as Node);
    const options = { signal: done.signal };
    // On all of the page: the browser would leave it to open a file that is dropped beside the conversation.
    window.addEventListener(
      "dragover",
      (event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setIsOver(isInside(event));
      },
      options,
    );
    window.addEventListener(
      "drop",
      (event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setIsOver(false);
        if (isInside(event) && !document.querySelector("dialog[open]")) onAdd([...event.dataTransfer!.files]);
      },
      options,
    );
    // Out of the window.
    window.addEventListener("dragleave", ({ relatedTarget }) => !relatedTarget && setIsOver(false), options);
    return () => done.abort();
  }, [isOn, form]);

  return {
    chosen,
    problem,
    isOver,
    isPreparing: chosen.some(({ photo }) => !photo),
    add,
    remove(key: string) {
      onChange();
      clear(current.current.filter((item) => item.key === key));
    },
    describe(key: string, description: string) {
      onChange();
      change(key, { description });
    },
    /** They have seen the problem, and go on without that photo. */
    forgetProblem: () => setProblem(""),
    /** For the message, and the field is empty again. */
    take(): NewPhoto[] {
      const photos = current.current.flatMap(({ key, photo, description }): NewPhoto[] =>
        photo ? [{ ...photo, key, ...(description.trim() && { description: description.trim() }) }] : [],
      );
      clear(current.current);
      setProblem("");
      return photos;
    },
  };
}

type Props = {
  photos: ReturnType<typeof useChosenPhotos>;
  /** Back to the message. */
  onDone: () => void;
};

/** Above the message: what each photo looks like, what it is called, and a way to take it out. */
export function ChosenPhotos({ photos: { chosen, remove, describe }, onDone }: Props) {
  const list = useRef<HTMLUListElement>(null);
  return (
    <ul
      ref={list}
      aria-label="Photos in this message"
      className="flex max-h-44 flex-col gap-1.5 overflow-y-auto pt-1 pr-0 pb-2"
    >
      {chosen.map(({ key, name, url, description }, index) => (
        <li key={key} className="flex items-center gap-2.5">
          <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-sm bg-card ring-1 ring-rule ring-inset">
            {url && (
              // eslint-disable-next-line @next/next/no-img-element -- from this tab's memory
              <img src={url} alt={name || `Photo ${index + 1}`} className="size-full object-cover" />
            )}
          </span>
          {url ? (
            <input
              value={description}
              maxLength={MAX_DESCRIPTION}
              onChange={({ target }) => describe(key, target.value)}
              onKeyDown={(event) => {
                // Not sent yet: they may still want to write something.
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                onDone();
              }}
              aria-label={`Description of photo ${index + 1}`}
              placeholder="Describe it (optional)"
              className="focus-ring h-11 min-w-0 flex-1 rounded-sm bg-card px-2.5 text-base -outline-offset-2 placeholder:text-ink-3 tablet:h-9"
            />
          ) : (
            <span className="flex-1 text-sm text-ink-2">Getting it ready…</span>
          )}
          <button
            type="button"
            data-remove
            aria-label={`Remove photo ${index + 1}`}
            title="Remove"
            onClick={() => {
              // The button goes away, and the focus with it.
              const buttons = [...(list.current?.querySelectorAll<HTMLElement>("[data-remove]") ?? [])];
              const next = buttons[index + 1] ?? buttons[index - 1];
              if (next) next.focus();
              else onDone();
              remove(key);
            }}
            className="focus-ring grid size-11 shrink-0 place-items-center rounded-md text-ink-2 -outline-offset-2 hover:bg-card tablet:size-9"
          >
            <X aria-hidden size={18} strokeWidth={1.75} />
          </button>
        </li>
      ))}
    </ul>
  );
}
