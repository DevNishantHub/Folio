import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { BookOpen, Clock, FolderKanban, Settings, Sun, Moon, Contrast } from 'lucide-react';
import { Logo } from './Logo';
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
      {/* Editorial minimal top bar — text-only desktop nav with flush active underline */}
      <header className="sticky top-0 z-30 bg-bg/95 backdrop-blur-sm border-b border-border pt-safe">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-8 min-w-0 h-full">
            <NavLink
              to="/"
              className="text-base font-semibold tracking-tight text-fg shrink-0 flex items-center gap-2.5 h-full"
            >
              <Logo size={24} />
              <span>Folio</span>
            </NavLink>

            <nav className="hidden md:flex items-center gap-6 h-full" aria-label="Primary">
              {navItems.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `relative h-full inline-flex items-center text-sm transition-colors ${
                      isActive
                        ? 'text-fg font-medium after:absolute after:bottom-0 after:left-0 after:right-0 after:h-[2px] after:bg-fg'
                        : 'text-fg-secondary hover:text-fg'
                    }`
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>
          </div>

          <button
            type="button"
            onClick={onCycleTheme}
            className="btn-icon -mr-2"
            title={`Theme: ${themeLabel} (click to switch)`}
            aria-label={`Switch theme, current theme ${themeLabel}`}
          >
            <ThemeIcon className="w-[18px] h-[18px]" strokeWidth={1.65} />
          </button>
        </div>
      </header>

      {/* Main page content */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 pb-[calc(6rem+env(safe-area-inset-bottom))] md:pb-12 min-w-0">
        {children}
      </main>

      {/* Mobile bottom navigation bar with active top rule */}
      <nav
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-bg/95 backdrop-blur-sm border-t border-border pb-safe"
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
                  `relative flex flex-col items-center justify-center gap-0.5 text-[11px] min-h-[44px] transition-colors ${
                    isActive
                      ? 'text-fg font-medium before:absolute before:top-0 before:left-1/4 before:right-1/4 before:h-[2px] before:bg-fg'
                      : 'text-fg-muted'
                  }`
                }
              >
                <Icon className="w-[18px] h-[18px]" strokeWidth={1.65} />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
