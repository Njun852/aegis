"use client";

import { useRef, useState } from "react";
import { attachFileAction } from "@/app/actions/finance";
import { DropOverlay, useFileDrop } from "@/components/forms/file-drop";
import { useToast } from "@/components/layout/toast-provider";
import { Button, Icon, IconButton } from "@/components/ui";
import { prepareUpload } from "./record-trail";
import type { ScannedFile } from "./scan-fill";

const ACCEPT = "image/*,application/pdf";
/** With a scan, still under the most a record can carry. */
const MAX_PROOFS = 10;

/**
 * The proof behind an entry being made: photos or PDFs of its receipt,
 * voucher or cheque, kept with the form and attached once it is saved. No AI
 * reads them; the scan box above does that.
 */
export function useProofs() {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<ScannedFile[]>([]);
  const [busy, setBusy] = useState(false);

  const add = async (picked: File[]) => {
    setBusy(true);
    const ready: ScannedFile[] = [];
    for (const file of picked.slice(0, MAX_PROOFS - files.length)) {
      try {
        ready.push({ name: file.name, dataUrl: await prepareUpload(file) });
      } catch (cause) {
        toast({ tone: "error", title: `${file.name} not added`, description: cause instanceof Error ? cause.message : "The file could not be read.", key: "finance-proof" });
      }
    }
    if (picked.length > MAX_PROOFS - files.length) {
      toast({ tone: "info", title: `Up to ${MAX_PROOFS} files`, description: "The rest were left out.", key: "finance-proof" });
    }
    // The same file picked twice is one proof.
    setFiles((current) => [...current, ...ready.filter((file, index) => ![...current, ...ready.slice(0, index)].some((other) => other.dataUrl === file.dataUrl))]);
    setBusy(false);
  };

  const { over, dropProps } = useFileDrop({
    accept: ACCEPT,
    multiple: true,
    disabled: busy || files.length >= MAX_PROOFS,
    disabledReason: busy ? "Still preparing the last file." : `An entry can carry up to ${MAX_PROOFS} files here.`,
    onFiles: (picked) => void add(picked),
  });

  /** Attaches them to the record just saved; returns the sentence its success message adds. */
  const attachProofs = async (recordRef: string, scan: ScannedFile | undefined): Promise<string> => {
    const mine = files.filter((file) => file.dataUrl !== scan?.dataUrl);
    const failed: string[] = [];
    const alsoOn = new Set<string>();
    // One at a time: each is close to the most one request can carry.
    for (const file of mine) {
      const result = await attachFileAction(recordRef, file.name, file.dataUrl).catch(() => null);
      if (result?.ok) result.alsoOn.forEach((ref) => alsoOn.add(ref));
      else failed.push(result ? `${file.name}: ${result.error}` : file.name);
    }
    if (failed.length > 0) {
      toast({ tone: "error", title: `Proof not attached to ${recordRef}`, description: `${failed.join(" ")} Open the entry to attach it.`, key: "finance-proof", durationMs: 12_000 });
    }
    const attached = mine.length - failed.length;
    if (attached === 0) return "";
    return ` ${attached} ${attached === 1 ? "document" : "documents"} attached.${alsoOn.size ? ` The same file is also on ${[...alsoOn].join(", ")}.` : ""}`;
  };

  const field = (
    <div
      {...dropProps}
      className="relative flex flex-col gap-2"
      style={{ padding: "10px 12px", border: "1px dashed var(--border-strong)", borderRadius: 12 }}
      role="group"
      aria-label="Proof or supporting documents"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex min-w-0 flex-col gap-0.5">
          <span style={{ fontSize: "11.5px", fontWeight: 600 }}>
            Proof / supporting documents <span style={{ fontWeight: 400, color: "var(--text-muted)" }}>(optional)</span>
          </span>
          <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>
            Receipt, voucher or cheque, as a photo or PDF.<span className="aegis-drop-hint"> Or drag files here.</span>
          </span>
        </span>
        <input
          ref={input}
          type="file"
          accept={ACCEPT}
          multiple
          hidden
          onChange={(event) => {
            const picked = [...(event.target.files ?? [])];
            event.target.value = "";
            if (picked.length) void add(picked);
          }}
        />
        <Button size="sm" variant="secondary" icon="paperclip" disabled={busy || files.length >= MAX_PROOFS} onClick={() => input.current?.click()}>
          {busy ? "Preparing…" : files.length ? "Attach another" : "Attach proof"}
        </Button>
      </div>
      {files.length > 0 && (
        <ul className="flex flex-col gap-1" style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {files.map((file) => (
            <li key={file.dataUrl.slice(-60) + file.name} className="flex items-center gap-2" style={{ fontSize: "12.5px" }}>
              <Icon name={file.dataUrl.startsWith("data:application/pdf") ? "file-text" : "image"} size={15} color="var(--text-muted)" />
              <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{file.name}</span>
              <IconButton icon="x" size={26} label={`Remove ${file.name}`} onClick={() => setFiles((current) => current.filter((entry) => entry !== file))} />
            </li>
          ))}
        </ul>
      )}
      {over && <DropOverlay label="Drop to attach as proof" compact />}
    </div>
  );

  return { field, busy, attachProofs };
}
