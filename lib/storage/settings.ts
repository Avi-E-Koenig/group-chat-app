export type StorageSettings = {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

/**
 * `storage` is null where there is none, as on previews. It may be there with photos off: files still get deleted then.
 * Names what is missing, and never says what the values are.
 */
export function readStorageSettings(env: Record<string, string | undefined>): {
  photosOn: boolean;
  storage: StorageSettings | null;
} {
  const names = {
    endpoint: "STORAGE_ENDPOINT",
    region: "STORAGE_REGION",
    bucket: "STORAGE_BUCKET",
    accessKeyId: "STORAGE_ACCESS_KEY_ID",
    secretAccessKey: "STORAGE_SECRET_ACCESS_KEY",
  };
  const photosOn = env.PHOTOS_ON === "true";
  const missing = Object.values(names).filter((name) => !env[name]);
  if (!photosOn && missing.length === Object.keys(names).length) return { photosOn, storage: null };
  if (missing.length > 0) throw new Error(`The photo storage isn't set up. Missing: ${missing.join(", ")}`);
  const storage = Object.fromEntries(Object.entries(names).map(([key, name]) => [key, env[name]!]));
  return { photosOn, storage: storage as StorageSettings };
}
