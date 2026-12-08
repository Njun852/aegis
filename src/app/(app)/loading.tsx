import { Skeleton } from "@/components/ui";

const CARD = {
  background: "var(--surface-card)",
  border: "1px solid var(--border-default)",
  borderRadius: "var(--radius-md)",
  boxShadow: "var(--shadow-card)",
};

/**
 * Shown the moment someone opens another module, while its records are read
 * on the server: the shape of a module page (title, tiles, a list), so the
 * sidebar click answers at once. Changes within a page (a tab, a drawer)
 * keep the page on screen instead; each shows its own progress.
 */
export default function Loading() {
  return (
    <div role="status" aria-label="Loading" className="flex flex-col gap-3.5">
      <Skeleton width={180} height={24} radius="var(--radius-sm)" />
      <div className="flex flex-wrap gap-1">
        {[96, 120, 88, 110].map((width) => (
          <Skeleton key={width} width={width} height={30} radius="var(--radius-sm)" />
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3 wide:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="flex flex-col gap-2" style={{ ...CARD, padding: "12px 14px" }}>
            <Skeleton width="55%" height={18} />
            <Skeleton width="80%" height={10} />
          </div>
        ))}
      </div>
      <div className="flex flex-col" style={{ ...CARD, overflow: "hidden" }}>
        {Array.from({ length: 8 }, (_, index) => (
          <div key={index} className="flex items-center gap-4" style={{ padding: "12px 14px", borderBottom: "1px solid var(--gray-50)" }}>
            <Skeleton width="28%" height={12} />
            <Skeleton width="18%" height={12} />
            <Skeleton width="14%" height={12} style={{ marginLeft: "auto" }} />
          </div>
        ))}
      </div>
    </div>
  );
}
