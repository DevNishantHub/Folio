import { Link } from 'react-router-dom';
import { ArrowLeft, Bookmark as BookmarkIcon, PanelLeft, RotateCw, SlidersHorizontal } from 'lucide-react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import { DisplayMenu, type DisplayMenuProps } from './DisplayMenu';

interface Props {
  title: string | undefined;
  toolbarVisible: boolean;
  sidebarOpen: boolean;
  setSidebarOpen: Dispatch<SetStateAction<boolean>>;
  displayMenuRef: RefObject<HTMLDivElement | null>;
  displayOpen: boolean;
  isBookmarked: boolean;
  toggleBookmark: () => void;
  displayMenu: DisplayMenuProps;
}

export function ReaderTopBar({
  title,
  toolbarVisible,
  sidebarOpen,
  setSidebarOpen,
  displayMenuRef,
  displayOpen,
  isBookmarked,
  toggleBookmark,
  displayMenu,
}: Props) {
  const { rotation, rotateBy, setDisplayOpen } = displayMenu;
  return (
        <header
          className={`absolute top-0 left-0 right-0 z-30 bg-bg/95 backdrop-blur-sm border-b border-border pt-safe transition-all duration-200 ${
            toolbarVisible
              ? 'opacity-100 translate-y-0'
              : 'opacity-0 -translate-y-full pointer-events-none'
          }`}
        >
          <div className="h-12 px-2 sm:px-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-0.5 min-w-0 flex-1">
              <Link to="/" className="btn-icon min-w-[44px] min-h-[44px]" aria-label="Back to library">
                <ArrowLeft className="w-[18px] h-[18px]" strokeWidth={1.7} />
              </Link>
              <button
                type="button"
                onClick={() => setSidebarOpen((v) => !v)}
                className={`btn-icon min-w-[44px] min-h-[44px] ${
                  sidebarOpen ? 'bg-surface-muted text-fg' : ''
                }`}
                aria-label="Toggle sidebar"
                title="Contents & Notes (T)"
              >
                <PanelLeft className="w-[18px] h-[18px]" strokeWidth={1.7} />
              </button>
              <h1 className="text-xs sm:text-sm font-medium text-fg truncate ml-1">
                {title || 'Loading...'}
              </h1>
            </div>

            <div className="flex items-center gap-0.5 shrink-0" ref={displayMenuRef}>
              <button
                type="button"
                onClick={() => rotateBy(90)}
                className="btn-icon min-w-[42px] min-h-[44px]"
                aria-label={`Rotate page sideways (currently ${rotation} degrees)`}
                title="Rotate 90° (R)"
              >
                <RotateCw className="w-[17px] h-[17px]" strokeWidth={1.7} />
              </button>

              <button
                type="button"
                onClick={toggleBookmark}
                className="btn-icon min-w-[42px] min-h-[44px]"
                aria-label={isBookmarked ? 'Remove bookmark' : 'Bookmark page'}
                title="Bookmark (B)"
              >
                <BookmarkIcon
                  className="w-[18px] h-[18px]"
                  strokeWidth={1.7}
                  fill={isBookmarked ? 'currentColor' : 'none'}
                />
              </button>

              <button
                type="button"
                onClick={() => setDisplayOpen(!displayOpen)}
                className={`btn-icon min-w-[44px] min-h-[44px] ${
                  displayOpen ? 'bg-surface-muted text-fg' : ''
                }`}
                aria-label="Display settings"
                aria-expanded={displayOpen}
                title="Layout, theme & zoom"
              >
                <SlidersHorizontal className="w-[18px] h-[18px]" strokeWidth={1.7} />
              </button>

              {displayOpen && <DisplayMenu {...displayMenu} />}
            </div>
          </div>
        </header>
  );
}
