import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Providers } from "./lib/auth";
import { GlowPointer } from "./components/fx";

const sans = Geist({ subsets: ["latin"], display: "swap", variable: "--font-geist-sans" });
const mono = Geist_Mono({ subsets: ["latin"], display: "swap", variable: "--font-geist-mono" });

export const metadata: Metadata = {
  title: "LeadOS — Lead finder & capture OS",
  description: "Find leads on maps and social, capture inbound, score, nurture and stay compliant. A teaching-friendly lead operating system with composable connectors.",
};

const themeInit = `(function(){try{var t=localStorage.getItem("leados-theme")||"dark";var d=t==="dark"||(t==="system"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d);}catch(e){}})();`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeInit }} /></head>
      <body><Providers>{children}</Providers><GlowPointer /></body>
    </html>
  );
}
