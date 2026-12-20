import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "배드민턴 경기이사",
    short_name: "배드민턴",
    description: "복식 개인전 명단, 대진, 점수, 순위",
    start_url: "/",
    display: "standalone",
    background_color: "#f3f6fb",
    theme_color: "#0071e3",
    orientation: "portrait",
    launch_handler: {
      client_mode: "navigate-existing",
    },
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-512-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
