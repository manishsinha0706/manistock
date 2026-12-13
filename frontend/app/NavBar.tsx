"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

const BOTTOM_NAV = [
  {
    href: "/",
    label: "Scanner",
    icon: (active: boolean) => (
      <svg className={`w-5 h-5 ${active ? "text-brand-600" : "text-slate-400"}`} fill="none" stroke="currentColor" strokeWidth={active ? 2.2 : 1.8} viewBox="0 0 24 24">
        <circle cx="11" cy="11" r="8" /><path strokeLinecap="round" d="M21 21l-4.35-4.35" />
      </svg>
    ),
  },
  {
    href: "/market",
    label: "Market",
    icon: (active: boolean) => (
      <svg className={`w-5 h-5 ${active ? "text-brand-600" : "text-slate-400"}`} fill="none" stroke="currentColor" strokeWidth={active ? 2.2 : 1.8} viewBox="0 0 24 24">
        <polyline points="22 7 13.5 15.5 8.5 10.5 2 17" /><polyline points="16 7 22 7 22 13" />
      </svg>
    ),
  },
  {
    href: "/my-stocks",
    label: "My Stocks",
    icon: (active: boolean) => (
      <svg className={`w-5 h-5 ${active ? "text-brand-600" : "text-slate-400"}`} fill="none" stroke="currentColor" strokeWidth={active ? 2.2 : 1.8} viewBox="0 0 24 24">
        <rect x="2" y="7" width="20" height="14" rx="2" /><path strokeLinecap="round" d="M16 7V5a2 2 0 00-2-2h-4a2 2 0 00-2 2v2" />
      </svg>
    ),
  },
  {
    href: "/alerts",
    label: "Alerts",
    icon: (active: boolean) => (
      <svg className={`w-5 h-5 ${active ? "text-brand-600" : "text-slate-400"}`} fill="none" stroke="currentColor" strokeWidth={active ? 2.2 : 1.8} viewBox="0 0 24 24">
        <path strokeLinecap="round" d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9" /><path strokeLinecap="round" d="M13.73 21a2 2 0 01-3.46 0" />
      </svg>
    ),
  },
  {
    href: "/backtest",
    label: "Backtest",
    icon: (active: boolean) => (
      <svg className={`w-5 h-5 ${active ? "text-brand-600" : "text-slate-400"}`} fill="none" stroke="currentColor" strokeWidth={active ? 2.2 : 1.8} viewBox="0 0 24 24">
        <polyline points="17 1 21 5 17 9" /><path strokeLinecap="round" d="M3 11V9a4 4 0 014-4h14" /><polyline points="7 23 3 19 7 15" /><path strokeLinecap="round" d="M21 13v2a4 4 0 01-4 4H3" />
      </svg>
    ),
  },
];

const DESKTOP_NAV = [
  { href: "/", label: "Scanner" },
  { href: "/market", label: "Market" },
  { href: "/my-stocks", label: "My Stocks" },
  { href: "/backtest", label: "Backtest" },
  { href: "/alerts", label: "Alerts" },
  { href: "/learn", label: "Learn" },
];

export default function NavBar() {
  const pathname = usePathname();
  const [hidden, setHidden] = useState(false);
  const lastY = useRef(0);

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      // hide when scrolling down past 60px, show when scrolling up
      if (y > lastY.current && y > 60) setHidden(true);
      else setHidden(false);
      lastY.current = y;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href);

  return (
    <>
      {/* Top header — slides up on scroll-down, slides back on scroll-up */}
      <header className={`border-b border-slate-200 bg-white shadow-sm sticky top-0 z-40 transition-transform duration-300 ${hidden ? "-translate-y-full" : "translate-y-0"}`}>
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6 sm:py-4">
          <a href="/" className="flex items-center gap-2 shrink-0">
            <span className="text-xl font-bold text-brand-700">MarketPulse</span>
            <span className="rounded bg-brand-100 px-1.5 py-0.5 text-xs font-semibold text-brand-700">AI</span>
          </a>

          {/* Desktop nav */}
          <nav className="hidden sm:flex items-center gap-6 text-sm font-medium text-slate-600">
            {DESKTOP_NAV.map(l => (
              <a
                key={l.href}
                href={l.href}
                className={`hover:text-slate-900 transition-colors ${isActive(l.href) ? "text-brand-700 font-semibold" : ""}`}
              >
                {l.label}
              </a>
            ))}
            <span className="text-slate-300">|</span>
            <span className="text-slate-400 text-xs">v0.7.0</span>
          </nav>
        </div>
      </header>

      {/* Mobile bottom nav bar */}
      <nav className="fixed bottom-0 left-0 right-0 z-40 sm:hidden bg-white border-t border-slate-200 shadow-[0_-2px_12px_rgba(0,0,0,0.08)]">
        <div className="flex items-stretch">
          {BOTTOM_NAV.map(item => {
            const active = isActive(item.href);
            return (
              <a
                key={item.href}
                href={item.href}
                className={`flex flex-1 flex-col items-center justify-center gap-0.5 py-2 px-1 transition-colors ${
                  active ? "text-brand-600" : "text-slate-400 hover:text-slate-600"
                }`}
              >
                {item.icon(active)}
                <span className={`text-[10px] leading-tight font-medium ${active ? "text-brand-600" : "text-slate-400"}`}>
                  {item.label}
                </span>
                {active && (
                  <span className="absolute bottom-0 w-6 h-0.5 rounded-full bg-brand-600" />
                )}
              </a>
            );
          })}
        </div>
        {/* Safe area spacer for iPhone home indicator */}
        <div className="h-safe-bottom" style={{ height: "env(safe-area-inset-bottom)" }} />
      </nav>

      {/* Spacer so content clears the bottom nav on mobile */}
      <div className="sm:hidden h-16" />
    </>
  );
}
