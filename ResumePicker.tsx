import { FileUp } from "lucide-react";
import { useRef } from "react";
import { Button } from "@/components/ui/button";

/** A button that opens a file picker for one PDF. */
export function ResumePicker(props: { label: string; onPick: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf"
        className="sr-only"
        aria-label={props.label}
        tabIndex={-1}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) props.onPick(file);
        }}
      />
      <Button type="button" variant="outline" onClick={() => input.current?.click()}>
        <FileUp /> {props.label}
      </Button>
    </>
  );
}
