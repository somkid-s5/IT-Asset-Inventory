/** @type {import('next').NextConfig} */
const nextConfig = {
  output: process.env.VERCEL ? undefined : "standalone",
  async rewrites() {
    const configuredBackend = process.env.BACKEND_URL?.trim();
    const configuredApiUrl = process.env.NEXT_PUBLIC_API_URL?.trim();

    let backendOrigin = "";
    if (configuredBackend && /^https?:\/\//i.test(configuredBackend)) {
      backendOrigin = configuredBackend.replace(/\/$/, "");
    } else if (configuredApiUrl && /^https?:\/\//i.test(configuredApiUrl)) {
      backendOrigin = configuredApiUrl.replace(/\/api\/?$/, "");
    } else if (process.env.NODE_ENV === "development") {
      backendOrigin = "http://localhost:3001";
    }

    if (!backendOrigin) return [];

    return [
      {
        source: "/api/:path*",
        destination: `${backendOrigin}/api/:path*`,
      },
      {
        source: "/uploads/:path*",
        destination: `${backendOrigin}/uploads/:path*`,
      },
    ];
  },
};

export default nextConfig;
