import type { AppView } from '../types/sound';

interface TopBarProps {
  activeView: AppView;
  onChangeView: (view: AppView) => void;
}

const NAV_ITEMS: { id: AppView; label: string }[] = [
  { id: 'telolet', label: 'Telolet' },
  { id: 'settings', label: 'Settings' },
];

export function TopBar({ activeView, onChangeView }: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#0E1013]/95 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:gap-8 sm:px-6 lg:px-8">
        {/* Zone 1: Single wordmark element */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onChangeView('telolet');
          }}
          className="font-display text-2xl font-bold tracking-tight text-[#F4F5F7] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-amber-500"
        >
          CabDeck
        </a>

        {/* Zone 2: Clean single-line text navigation links */}
        <nav aria-label="Main navigation" className="hidden items-center gap-6 sm:flex">
          {NAV_ITEMS.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onChangeView(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative py-2 text-sm font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-amber-500 ${
                  isActive ? 'text-[#F4F5F7]' : 'text-[#9CA3AF] hover:text-[#F4F5F7]'
                }`}
              >
                {item.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 -bottom-[11px] h-[2px] bg-amber-500"
                  />
                )}
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
