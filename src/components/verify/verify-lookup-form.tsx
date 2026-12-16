"use client";

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { Field, Input, describedBy } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { normaliseReference } from "@/lib/verify/reference";

export function VerifyLookupForm({ initial = "" }: { initial?: string }) {
  const router = useRouter();
  const id = useId();
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | undefined>();

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const reference = normaliseReference(value);
    if (!reference) {
      setError("References are 5–64 letters, numbers or dashes, as printed on the document.");
      return;
    }
    router.push(`/verify/${encodeURIComponent(reference)}`);
  }

  return (
    <form onSubmit={onSubmit} noValidate className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-start">
      <Field id={id} label="Record reference" error={error} className="flex-1" hideLabel>
        <Input
          id={id}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError(undefined);
          }}
          placeholder="e.g. CF-7K2M-9QXA"
          autoComplete="off"
          spellCheck={false}
          invalid={Boolean(error)}
          aria-describedby={describedBy(id, { error })}
          className="h-12 font-mono uppercase placeholder:normal-case placeholder:font-sans"
        />
      </Field>
      <Button type="submit" size="lg" leadingIcon={<Search className="size-4" />}>
        Verify
      </Button>
    </form>
  );
}
