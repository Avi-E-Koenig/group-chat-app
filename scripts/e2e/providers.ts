// Loaded into the app under test (`server.ts`), so signing in with Google, GitHub or Discord never leaves this computer.
import { withFakeProviders } from "../../lib/auth/providers-fake.ts";

globalThis.fetch = withFakeProviders(globalThis.fetch);
