import type { Metadata, Viewport } from "next";
import { Chakra_Petch, Noto_Sans, Noto_Sans_Kannada } from "next/font/google";
import "./globals.css";

const display = Chakra_Petch({ subsets: ["latin"], weight: ["500", "600", "700"], variable: "--font-display" });
const body = Noto_Sans({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-body" });
const bodyKn = Noto_Sans_Kannada({ subsets: ["kannada"], weight: ["400", "500", "600"], variable: "--font-body-kn" });

export const metadata: Metadata = {
  title: "Sarathi — Adichunchanagiri University admissions assistant | ಸಾರಥಿ",
  description:
    "Ask Sarathi about admissions, courses, fees, eligibility, hostels and campus facilities at Adichunchanagiri University, in Kannada or English.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#050B14",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${bodyKn.variable}`}>
      <body>{children}</body>
    </html>
  );
}
