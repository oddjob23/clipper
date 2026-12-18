import { Download, Loader2, Menu, Play } from "lucide-react";
import type { StudioTabDef } from "./SidebarNav";

interface TopCommandBarProps {
  activeTabDef: StudioTabDef;
  itemCountLabel: string;
  isSimulating: boolean;
  simulationStage: string | null;
  onOpenMobileNav: () => void;
  onOpenImport: () => void;
  onSimulateMatch: () => void;
}

export function TopCommandBar({
  activeTabDef,
  itemCountLabel,
  isSimulating,
  simulationStage,
  onOpenMobileNav,
  onOpenImport,
  onSimulateMatch,
}: TopCommandBarProps) {
  return (
    <header className="sticky top-0 z-20 flex min-h-[52px] items-center justify-between gap-3 border-b border-hairline bg-canvas/95 px-4 py-1.5 backdrop-blur-sm sm:px-6">
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          onClick={onOpenMobileNav}
          aria-label="Open studio navigation"
          className="inline-flex min-h-10 w-10 shrink-0 items-center justify-center rounded-md text-ink-subtle transition-colors hover:bg-surface-2 hover:text-ink lg:hidden"
        >
          <Menu className="h-4 w-4" aria-hidden="true" />
        </button>

        <div className="flex min-w-0 items-baseline gap-2.5">
          <h1 className="truncate text-[15px] font-semibold tracking-[-0.02em] text-ink">
            {activeTabDef.id === "editor" ? "Studio Editor" : activeTabDef.label}
          </h1>
          <span className="hidden truncate text-[12px] text-ink-subtle tabular-nums sm:inline">
            {itemCountLabel}
          </span>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={onOpenImport}
          className="button-secondary hidden shrink-0 whitespace-nowrap sm:inline-flex"
        >
          <Download className="h-3.5 w-3.5 shrink-0 text-ink-subtle" aria-hidden="true" />
          <span>Import Short</span>
        </button>

        <button
          type="button"
          onClick={onSimulateMatch}
          disabled={isSimulating}
          className="button-primary shrink-0 whitespace-nowrap min-w-[144px]"
        >
          {isSimulating ? (
            <>
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
              <span className="tabular-nums truncate max-w-[180px]">
                {simulationStage || "Simulating…"}
              </span>
            </>
          ) : (
            <>
              <Play
                className="h-3.5 w-3.5 shrink-0 translate-x-[0.5px] fill-current"
                aria-hidden="true"
              />
              <span>Simulate Match</span>
            </>
          )}
        </button>
      </div>
    </header>
  );
}
