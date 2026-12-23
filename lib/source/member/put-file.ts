/** Without a byte getting through for this long, the connection is dead. A large photo may well take minutes. */
const STALLED_MS = 30_000;

type Options = { signal: AbortSignal; onProgress: (bytes: number) => void };

/** Uploads a file to a signed link. Not `fetch`, which doesn't say how far it is. */
export function putFile(url: string, file: Blob, { signal, onProgress }: Options): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const request = new XMLHttpRequest();
    let timer: ReturnType<typeof setTimeout>;
    const stop = () => request.abort();
    const isAlive = () => {
      clearTimeout(timer);
      timer = setTimeout(stop, STALLED_MS);
    };
    request.upload.onprogress = ({ loaded }) => {
      isAlive();
      onProgress(loaded);
    };
    request.onloadend = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      if (request.status === 200) resolve();
      else reject(new Error(`The storage answered ${request.status}`));
    };
    signal.addEventListener("abort", stop);
    request.open("PUT", url);
    request.setRequestHeader("content-type", file.type);
    isAlive();
    request.send(file);
  });
}
