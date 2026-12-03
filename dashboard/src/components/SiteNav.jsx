// Synchronized floating frosted blur glass navbar with scroll-spy section tracking.
import { useEffect, useState } from 'react';
import { Github, Menu, X } from 'lucide-react';
import { REPO_URL } from '../../seo/nav.js';
import PeakclipsLogo from './PeakclipsLogo';

const SECTION_LINKS = [
  { id: 'top', label: 'Overview' },
  { id: 'overview', label: 'Platform' },
  { id: 'workbench', label: 'Workbench' },
  { id: 'features', label: 'Signals' },
  { id: 'showcase', label: 'Examples' },
  { id: 'publish', label: 'Publishing' },
  { id: 'engine', label: 'Router' },
  { id: 'faq', label: 'FAQ' },
];

export default function SiteNav({ className = '', onLaunchApp = undefined }) {
  const [scrolled, setScrolled] = useState(false);
  const [activeId, setActiveId] = useState('top');
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    let ticking = false;

    const updateScrollState = () => {
      ticking = false;
      const y = window.scrollY || 0;
      setScrolled(y > 20);

      // Determine which section currently leads inside the viewport below the floating pill
      const offset = 150;
      let current = 'top';
      for (const item of SECTION_LINKS) {
        const el = document.getElementById(item.id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top <= offset) {
          current = item.id;
        }
      }
      setActiveId(current);
    };

    const onScroll = () => {
      if (!ticking) {
        ticking = true;
        window.requestAnimationFrame(updateScrollState);
      }
    };

    updateScrollState();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && mobileOpen) setMobileOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  const handleNavClick = (e, id) => {
    const target = document.getElementById(id);
    if (!target) return;
    e.preventDefault();
    setMobileOpen(false);
    setActiveId(id);
    if (id === 'top') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleStudioClick = (e) => {
    setMobileOpen(false);
    if (onLaunchApp) {
      e.preventDefault();
      onLaunchApp();
    }
  };

  return (
    <div className={className}>
      <header
        data-osn
        className="fixed inset-x-0 top-0 z-50 px-3 sm:px-6 pt-3 sm:pt-4 pb-2 bg-gradient-to-b from-[#0a0a0b]/95 via-[#0a0a0b]/55 to-transparent pointer-events-none"
      >
        <a
          href="#top"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-[70] focus:px-3.5 focus:py-2 focus:rounded-full focus:bg-[#f4f1ea] focus:text-[#0a0a0b] focus:text-xs focus:font-medium pointer-events-auto"
        >
          Skip to content
        </a>

        <div
          className={`pointer-events-auto max-w-[74rem] mx-auto h-14 px-3 pl-4 rounded-full backdrop-blur-xl transition-[transform,background-color,border-color,box-shadow] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] flex items-center justify-between gap-3 ${
            scrolled
              ? 'translate-y-0.5 bg-[#121215]/72 border border-[rgba(244,241,234,0.2)] shadow-[0_18px_46px_-14px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(244,241,234,0.1)]'
              : 'translate-y-0 bg-[#121215]/52 border border-[rgba(244,241,234,0.14)] shadow-[0_10px_30px_-14px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(244,241,234,0.06)]'
          }`}
        >
          <a
            href="#top"
            onClick={(e) => handleNavClick(e, 'top')}
            aria-label="Peakclips home"
            className="inline-flex items-center min-h-[44px] shrink-0 text-[#f4f1ea] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#f4f1ea] focus-visible:rounded-full"
          >
            <PeakclipsLogo size={22} showWordmark />
          </a>

          <nav aria-label="Main section navigation" className="hidden lg:flex items-center gap-0.5 xl:gap-1 min-w-0">
            {SECTION_LINKS.map((item) => {
              const active = activeId === item.id;
              return (
                <a
                  key={item.id}
                  href={`/#${item.id}`}
                  aria-current={active ? 'location' : undefined}
                  onClick={(e) => handleNavClick(e, item.id)}
                  className={`px-2.5 xl:px-3 py-1.5 rounded-full text-[13px] font-medium whitespace-nowrap transition-[background-color,color] duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#f4f1ea] ${
                    active
                      ? 'bg-[rgba(244,241,234,0.14)] text-[#f4f1ea]'
                      : 'text-[#8d8b86] hover:text-[#f4f1ea] hover:bg-[rgba(244,241,234,0.06)]'
                  }`}
                >
                  {item.label}
                </a>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Peakclips MIT Core on GitHub"
              className="hidden sm:inline-flex items-center gap-1.5 h-10 px-3 rounded-full text-xs font-medium text-[#b9b6af] hover:text-[#f4f1ea] hover:bg-[rgba(244,241,234,0.06)] transition-[color,background-color] duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#f4f1ea]"
            >
              <Github size={15} strokeWidth={1.5} aria-hidden="true" />
              <span>GitHub</span>
            </a>

            <button
              type="button"
              onClick={handleStudioClick}
              className="landing-cta-primary !h-11 sm:!h-10 !px-4 !text-[13px]"
            >
              <span>Start clipping</span>
            </button>

            <button
              type="button"
              aria-expanded={mobileOpen}
              aria-controls="osn-mobile-drawer"
              aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
              onClick={() => setMobileOpen((v) => !v)}
              className="lg:hidden inline-flex items-center justify-center w-11 h-11 rounded-full border border-[rgba(244,241,234,0.18)] text-[#f4f1ea] hover:bg-[#1c1c20] transition-[background-color] duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#f4f1ea]"
            >
              {mobileOpen ? (
                <X size={16} strokeWidth={1.5} aria-hidden="true" />
              ) : (
                <Menu size={16} strokeWidth={1.5} aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <nav
            id="osn-mobile-drawer"
            aria-label="Mobile section navigation"
            className="pointer-events-auto lg:hidden mt-2 max-w-[74rem] mx-auto rounded-[20px] p-3 bg-[#111113]/95 backdrop-blur-xl border border-[rgba(244,241,234,0.18)] shadow-[0_20px_50px_-15px_rgba(0,0,0,0.9)] space-y-1"
          >
            {SECTION_LINKS.map((item) => {
              const active = activeId === item.id;
              return (
                <a
                  key={item.id}
                  href={`/#${item.id}`}
                  aria-current={active ? 'location' : undefined}
                  onClick={(e) => handleNavClick(e, item.id)}
                  className={`flex items-center justify-between min-h-[44px] px-4 rounded-[12px] text-sm font-medium transition-[background-color,color] duration-150 ${
                    active
                      ? 'bg-[rgba(244,241,234,0.12)] text-[#f4f1ea]'
                      : 'text-[#b9b6af] hover:bg-[#1c1c20] hover:text-[#f4f1ea]'
                  }`}
                >
                  <span>{item.label}</span>
                  {active && <span className="w-1.5 h-1.5 rounded-full bg-[#c98a3b]" aria-hidden="true" />}
                </a>
              );
            })}
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setMobileOpen(false)}
              className="flex items-center gap-2 min-h-[44px] px-4 rounded-[12px] text-sm font-medium text-[#b9b6af] hover:bg-[#1c1c20] hover:text-[#f4f1ea] border-t border-[rgba(244,241,234,0.1)] pt-2 mt-1"
            >
              <Github size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>View Source on GitHub</span>
            </a>
          </nav>
        )}
      </header>
    </div>
  );
}
