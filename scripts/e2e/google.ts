// Loaded into the app under test (`server.ts`), so signing in with Google never leaves this computer.
import { withFakeGoogle } from "../../lib/auth/google-fake.ts";

globalThis.fetch = withFakeGoogle(globalThis.fetch);
