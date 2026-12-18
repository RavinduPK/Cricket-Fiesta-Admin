'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';

export default function InitialPageLoader() {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(false), 750);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div
      className={`cricket-loader-overlay transition-opacity duration-300 ${
        visible ? 'opacity-100' : 'pointer-events-none opacity-0'
      }`}
      role="status"
      aria-label="Loading Cricket Fiesta"
      aria-hidden={!visible}
    >
      <div className="cricket-loader">
        <span className="cricket-loader-glow" />
        <span className="cricket-loader-ring" />
        <Image
          src="/cricket-loader.png"
          alt=""
          width={500}
          height={500}
          priority
          className="cricket-loader-illustration"
        />
      </div>
      <span className="sr-only">Loading...</span>
    </div>
  );
}
