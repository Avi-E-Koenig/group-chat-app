import { WifiOff } from "lucide-react";
import type { Connection } from "@/lib/source/chat-source";
import { typingText } from "./typing-text";

/** Below the messages: a lost connection, or else who is typing. */
export const StatusLine = ({ connection, typing = [] }: { connection: Connection; typing?: string[] }) => (
  <>
    <p role="status" className="sr-only">
      {connection === "offline" ? "You’re offline" : connection === "reconnecting" ? "Reconnecting" : ""}
    </p>
    <p className="flex h-7 shrink-0 items-center gap-2 px-4 text-xs text-ink-2 tablet:px-6 desktop:px-8">
      {connection === "connected" ? (
        typing.length > 0 && (
          <>
            <span aria-hidden className="typing-dots flex gap-0.75 rounded-md bg-card px-2 py-1.5">
              <i />
              <i />
              <i />
            </span>
            {typingText(typing)}
          </>
        )
      ) : (
        <>
          <WifiOff aria-hidden size={14} strokeWidth={1.75} />
          {connection === "offline" ? "You’re offline. New messages will wait." : "Reconnecting…"}
        </>
      )}
    </p>
  </>
);
