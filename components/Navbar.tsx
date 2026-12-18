import React from 'react';
import Link from 'next/link';
import Image from 'next/image';
import {
  BarChart3,
  ShieldCheck,
  PlusCircle,
  Users,
  PlayCircle,
  Table,
  UserCheck,
  GitBranch,
} from 'lucide-react';
import ThemeToggleButton from '@/components/ThemeToggleButton';

export default function Navbar() {
  return (
    <nav className="bg-gradient-to-r from-blue-600 via-blue-700 to-blue-800 border-b border-blue-800 px-6 py-3.5 sticky top-0 z-50 shadow-md">
      <div className="relative max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
        <Link href="/" className="flex items-center gap-2.5">
          <div className="relative w-14 h-12 flex-shrink-0">
            <Image
              src="/logo.png?v=2"
              alt="CSSA Cricket Fiesta Logo"
              fill
              sizes="56px"
              unoptimized
              className="object-contain drop-shadow-sm"
              priority
            />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-wide leading-tight flex items-center gap-2">
              <span className="inline-flex items-baseline">
                <span>Cricket Fiesta</span>
                <span className="inline-block animate-year-loop text-blue-100">&apos;27</span>
              </span>
              <span className="text-blue-700 text-[11px] font-bold px-2 py-0.5 rounded-full bg-white">
                Admin
              </span>
            </h1>
            <p className="text-xs text-blue-100">Match Control & Scoring Console</p>
          </div>
        </Link>

        <div className="flex flex-wrap items-center justify-end gap-2 sm:gap-3 text-sm font-semibold">
          <Link
            href="/matches"
            className="flex items-center gap-1.5 text-white/90 hover:text-white px-3 py-1.5 rounded-lg hover:bg-blue-600 transition"
          >
            <PlayCircle className="w-4 h-4" />
            Matches
          </Link>
          <Link
            href="/matches/schedule"
            className="flex items-center gap-1.5 text-white/90 hover:text-white px-3 py-1.5 rounded-lg hover:bg-blue-600 transition"
          >
            <GitBranch className="w-4 h-4" />
            Fixtures
          </Link>
          <Link
            href="/teams"
            className="flex items-center gap-1.5 text-white/90 hover:text-white px-3 py-1.5 rounded-lg hover:bg-blue-600 transition"
          >
            <ShieldCheck className="w-4 h-4" />
            Teams
          </Link>
          <Link
            href="/points-table"
            className="flex items-center gap-1.5 text-white/90 hover:text-white px-3 py-1.5 rounded-lg hover:bg-blue-600 transition"
          >
            <Table className="w-4 h-4" />
            Points Table
          </Link>
          <Link
            href="/stats"
            className="flex items-center gap-1.5 text-white/90 hover:text-white px-3 py-1.5 rounded-lg hover:bg-blue-600 transition"
          >
            <BarChart3 className="w-4 h-4" />
            Stats
          </Link>
          <Link
            href="/registration"
            className="flex items-center gap-1.5 text-white/90 hover:text-white px-3 py-1.5 rounded-lg hover:bg-blue-600 transition"
          >
            <UserCheck className="w-4 h-4" />
            Registration
          </Link>
          <Link
            href="/matches/schedule"
            className="flex items-center gap-1.5 bg-white hover:bg-blue-50 text-blue-700 px-3.5 py-1.5 rounded-lg shadow-sm transition font-bold"
          >
            <PlusCircle className="w-4 h-4" />
            New Match
          </Link>
        </div>
        <ThemeToggleButton className="absolute right-0 top-0 z-10 md:static md:ml-2" />
      </div>
    </nav>
  );
}
