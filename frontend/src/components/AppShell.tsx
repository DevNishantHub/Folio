import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { BookOpen, Clock, FolderKanban, Settings, Sun, Moon, Contrast } from 'lucide-react';
import type { ThemeMode } from '../types';

interface AppShellProps {
  children: ReactNode;
  theme: ThemeMode;
  onCycleTheme: () => void;
}

const navItems = [
  { to: '/', label: 'Library', icon: BookOpen, end: true },
  { to: '/recent', label: 'Recent', icon: Clock, end: false },
  { to: '/collections', label: 'Collections', icon: FolderKanban, end: false },
  { to: '/settings', label: 'Settings', icon: Settings, end: false },
];

export function AppShell({ children, theme, onCycleTheme }: AppShellProps) {
  const ThemeIcon = theme === 'dark' ? Moon : theme === 'comfort' ? Contrast : Sun;
  const themeLabel = theme === 'dark' ? 'Dark' : theme === 'comfort' ? 'Comfort' : 'Light';

  return (
    <div className="min-h-[100dvh] flex flex-col bg-bg text-fg">
      {/* Top minimal header */}
      <header className="sticky top-0 z-30 bg-bg/95 backdrop-blur-sm border-b border-border pt-safe">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-8 min-w-0">
            <NavLink to="/" className="text-base font-semibold tracking-tight text-fg shrink-0">
              Folio
            </NavLink>

            <nav className="hidden md:flex items-center gap-1" aria-label="Primary">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) =>
                      `inline-flex items-center gap-2 px-3 py-1.5 text-sm rounded-sm transition-colors ${
                        isActive
                          ? 'text-fg bg-surface-muted font-medium'
                          : 'text-fg-secondary hover:text-fg hover:bg-surface-muted/60'
                      }`
                    }
                  >
                    <Icon className="w-4 h-4" strokeWidth={1.6} />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onCycleTheme}
              className="btn-icon px-2.5 gap-1.5 text-xs"
              title={`Theme: ${themeLabel} (click to switch)`}
              aria-label={`Switch theme, current theme ${themeLabel}`}
            >
              <ThemeIcon className="w-4 h-4" strokeWidth={1.75} />
              <span className="hidden sm:inline">{themeLabel}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main page content */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-8 pb-24 md:pb-12 min-w-0">
        {children}
      </main>

      {/* Mobile bottom navigation bar */}
      <nav
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-bg border-t border-border pb-safe"
        aria-label="Mobile navigation"
      >
        <div className="grid grid-cols-4 h-14">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `flex flex-col items-center justify-center gap-0.5 text-[11px] min-h-[44px] ${
                    isActive ? 'text-fg font-medium' : 'text-fg-muted'
                  }`
                }
              >
                <Icon className="w-[18px] h-[18px]" strokeWidth={1.7} />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
