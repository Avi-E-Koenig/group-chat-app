import { expect, it } from "vitest";
import { readStorageSettings } from "./settings.ts";

const env = {
  STORAGE_ENDPOINT: "https://storage.example",
  STORAGE_REGION: "eu-central-1",
  STORAGE_BUCKET: "photos",
  STORAGE_ACCESS_KEY_ID: "id",
  STORAGE_SECRET_ACCESS_KEY: "very-secret",
};

it("keeps photos off unless they are switched on", () => {
  expect(readStorageSettings({})).toEqual({ photosOn: false, storage: null });
  for (const PHOTOS_ON of [undefined, "", "1", "TRUE"])
    expect(readStorageSettings({ ...env, PHOTOS_ON })).toMatchObject({
      photosOn: false,
      storage: { bucket: "photos" },
    });
  expect(readStorageSettings({ ...env, PHOTOS_ON: "true" })).toMatchObject({ photosOn: true });
});

it("says what is missing, and no values", () => {
  expect(() => readStorageSettings({ PHOTOS_ON: "true" })).toThrow("STORAGE_ENDPOINT, STORAGE_REGION");
  const partly = () => readStorageSettings({ ...env, STORAGE_BUCKET: "" });
  expect(partly).toThrow("Missing: STORAGE_BUCKET");
  expect(partly).not.toThrow("very-secret");
});
