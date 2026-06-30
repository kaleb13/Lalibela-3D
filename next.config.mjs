/** @type {import('next').NextConfig} */
const nextConfig = {
  // React Three Fiber's <Canvas> owns its own renderer root on the canvas
  // element. StrictMode's dev-only double-mount calls createRoot() twice on
  // that same node, which logs a harmless "already passed to createRoot"
  // warning. R3F doesn't benefit from StrictMode, so we disable it.
  reactStrictMode: false,
  transpilePackages: ["three"],
};

export default nextConfig;
