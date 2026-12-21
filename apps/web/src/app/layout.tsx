import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Classroom AI",
    template: "%s · Classroom AI",
  },
  description:
    "A persistent 3D AI teacher with live whiteboard, voice conversation, academic memory and Cambridge IGCSE examination mode.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0e1418",
};

/**
 * Theme is applied before paint by an inline script so the first frame is
 * already correct (no flash). Stored preference wins; otherwise dark — the
 * classroom is a dark-room product by design.
 */
const themeScript = `(function(){try{var t=localStorage.getItem("classroom-theme");if(t!=="light"&&t!=="dark")t="dark";document.documentElement.dataset.theme=t;}catch(e){document.documentElement.dataset.theme="dark";}})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
