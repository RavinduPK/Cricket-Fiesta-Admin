import Image from 'next/image';

export default function Loading() {
  return (
    <div className="cricket-loader-overlay" role="status" aria-label="Loading Cricket Fiesta">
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
