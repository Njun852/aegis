"use client";

import { useEffect, useRef, useState, type CSSProperties, type DragEvent } from "react";
import { Icon } from "@/components/ui";
import { useToast } from "@/components/layout/toast-provider";

/** Whether a drag carries files from the computer, not text or a link from the page. */
function carriesFiles(event: DragEvent) {
  return Array.from(event.dataTransfer?.types ?? []).includes("Files");
}

/** Whether a file fits an `accept` string like "image/*,application/pdf" or ".pdf". */
export function fileMatches(file: File, accept: string | undefined): boolean {
  if (!accept) return true;
  const type = file.type.toLowerCase();
  const name = file.name.toLowerCase();
  return accept
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
    .some((rule) => {
      if (rule.startsWith(".")) return name.endsWith(rule);
      if (rule.endsWith("/*")) return type.startsWith(rule.slice(0, -1));
      return type === rule;
    });
}

/** "a photo or PDF", "an image" — what the box takes, for the message when a file does not fit. */
function describeAccept(accept: string | undefined): string {
  if (!accept) return "a file";
  const image = /image\//.test(accept);
  const pdf = /pdf/.test(accept);
  if (image && pdf) return "a photo or PDF";
  if (image) return /image\/\*/.test(accept) ? "a photo or image" : "a PNG, JPEG or WebP image";
  if (pdf) return "a PDF";
  if (/xlsx/.test(accept)) return "an Excel, Word, CSV or text file";
  return "a supported file";
}

/**
 * While any drop box is on screen, a file dropped beside it is ignored rather
 * than opened by the browser, which would leave the page and lose the form.
 */
function useGuardPage(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const guard = (event: globalThis.DragEvent) => {
      if (Array.from(event.dataTransfer?.types ?? []).includes("Files")) event.preventDefault();
    };
    window.addEventListener("dragover", guard);
    window.addEventListener("drop", guard);
    return () => {
      window.removeEventListener("dragover", guard);
      window.removeEventListener("drop", guard);
    };
  }, [active]);
}

export interface FileDropOptions {
  /** The same `accept` string the file picker uses; files that do not fit are turned away. */
  accept?: string;
  /** Take every dropped file, or only the first. */
  multiple?: boolean;
  /** Busy or not allowed: a drop is turned away with this reason, or quietly if none. */
  disabled?: boolean;
  disabledReason?: string;
  onFiles: (files: File[]) => void;
}

/**
 * Lets a box take files dragged in from the computer, the same as picking them
 * with its button. Spread `dropProps` on the box, give it `position: relative`,
 * and show `<DropOverlay>` while `over` is true.
 */
export function useFileDrop({ accept, multiple = false, disabled = false, disabledReason, onFiles }: FileDropOptions) {
  const toast = useToast();
  const [over, setOver] = useState(false);
  // dragenter and dragleave fire for every child the pointer crosses.
  const depth = useRef(0);
  useGuardPage(true);

  const dropProps = {
    onDragEnter(event: DragEvent) {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      depth.current += 1;
      if (!disabled) setOver(true);
    },
    onDragOver(event: DragEvent) {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = disabled ? "none" : "copy";
    },
    onDragLeave(event: DragEvent) {
      if (!carriesFiles(event)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setOver(false);
    },
    onDrop(event: DragEvent) {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      // A box inside another (a scan box in a form that also takes files) keeps the drop.
      event.stopPropagation();
      depth.current = 0;
      setOver(false);
      if (disabled) {
        if (disabledReason) toast({ tone: "error", title: "Not now", description: disabledReason, key: "file-drop" });
        return;
      }
      const dropped = Array.from(event.dataTransfer.files);
      const fitting = dropped.filter((file) => fileMatches(file, accept));
      if (fitting.length === 0) {
        toast({
          tone: "error",
          title: "That file can't be used here",
          description: `Drop ${describeAccept(accept)}.`,
          key: "file-drop",
        });
        return;
      }
      if (fitting.length < dropped.length) {
        toast({
          tone: "info",
          title: `${dropped.length - fitting.length} file${dropped.length - fitting.length === 1 ? "" : "s"} skipped`,
          description: `Only ${describeAccept(accept)} can be used here.`,
          key: "file-drop",
        });
      } else if (!multiple && fitting.length > 1) {
        toast({ tone: "info", title: "Only the first file was used", description: fitting[0].name, key: "file-drop" });
      }
      onFiles(multiple ? fitting : fitting.slice(0, 1));
    },
  };

  return { over, dropProps };
}

/** The highlight over a box while a file is dragged onto it. Its parent needs `position: relative`. */
export function DropOverlay({
  label,
  radius = 12,
  compact = false,
  tall = false,
}: {
  label: string;
  radius?: number | string;
  /** Small boxes: a smaller icon and label. */
  compact?: boolean;
  /** A box taller than the screen: the label sits near its top, where it can be seen. */
  tall?: boolean;
}) {
  return (
    <div
      aria-hidden
      style={{
        ...OVERLAY,
        borderRadius: radius,
        fontSize: compact ? "11px" : "12.5px",
        alignItems: tall ? "flex-start" : "center",
        paddingTop: tall ? 120 : 6,
      }}
    >
      <span className="flex items-center" style={{ gap: compact ? 5 : 8, position: tall ? "sticky" : undefined, top: tall ? 120 : undefined }}>
        <Icon name="upload" size={compact ? 13 : 18} />
        {label}
      </span>
    </div>
  );
}

const OVERLAY: CSSProperties = {
  position: "absolute",
  inset: 0,
  zIndex: 5,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  border: "2px dashed var(--accent-primary)",
  background: "color-mix(in srgb, var(--accent-soft) 92%, transparent)",
  color: "var(--accent-primary)",
  fontWeight: 600,
  pointerEvents: "none",
  textAlign: "center",
  padding: 6,
};
