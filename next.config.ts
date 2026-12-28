import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["**.adcproxy.io", "**.app.github.dev"],
};

export default nextConfig;
