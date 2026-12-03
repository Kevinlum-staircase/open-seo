import type { FormEvent, ReactNode } from "react";
import { Button } from "@/client/components/ui/button";

// Shared pieces of the Internal links tab (specs/0020).

export function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
      {children}
    </section>
  );
}

export function Notes({ notes }: { notes: string[] }) {
  if (notes.length === 0) return null;
  return (
    <ul className="space-y-1 text-sm text-muted-foreground">
      {notes.map((note) => (
        <li key={note}>{note}</li>
      ))}
    </ul>
  );
}

export function SearchForm({
  children,
  onSubmit,
  submitLabel,
  busy,
}: {
  children: ReactNode;
  onSubmit: () => void;
  submitLabel: string;
  busy: boolean;
}) {
  return (
    <form
      className="flex flex-col gap-2 sm:flex-row"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {children}
      <Button type="submit" disabled={busy} className="sm:w-auto">
        {submitLabel}
      </Button>
    </form>
  );
}
