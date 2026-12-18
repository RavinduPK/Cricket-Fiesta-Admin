import type { Metadata } from 'next';
import './globals.css';
import Navbar from '@/components/Navbar';
import InitialPageLoader from '@/components/InitialPageLoader';
import RainDelayTheme from '@/components/RainDelayTheme';

export const metadata: Metadata = {
  title: 'CSSA Cricket Fiesta - Scorer Admin Panel',
  description: 'Live cricket scoring management with team logos & player photos',
  icons: {
    icon: '/logo.png',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="bg-[#f5f9ff] text-blue-950 min-h-screen">
        <InitialPageLoader />
        <RainDelayTheme />
        <Navbar />
        <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          {children}
        </main>
      </body>
    </html>
  );
}
