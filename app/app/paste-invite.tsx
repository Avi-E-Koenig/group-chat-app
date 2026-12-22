"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Button } from "@/app/ui/button";
import { Field } from "@/app/ui/field";
import { inviteCodeIn } from "@/lib/domain/club";

export function PasteInvite() {
  const router = useRouter();
  const [text, setText] = useState("");
  const [failed, setFailed] = useState(false);

  function open(event: FormEvent) {
    event.preventDefault();
    const code = inviteCodeIn(text);
    setFailed(!code);
    if (code) router.push(`/join/${code}`);
  }

  return (
    <form onSubmit={open} className="flex flex-col gap-3">
      <Field
        label="Invite link"
        name="invite"
        autoComplete="off"
        required
        hint="Someone in the club can send you one."
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {failed && (
        <p role="alert" className="text-sm text-danger">
          That isn’t an invite link. It ends in /join/ and a long code.
        </p>
      )}
      <Button look="secondary" type="submit">
        Open the invite
      </Button>
    </form>
  );
}
