import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ACU Saarthi - Adichunchanagiri University AI Robot Assistant | ಎಸಿಯು ಸಾರಥಿ",
  description:
    "Official Voice & AI Assistant for Adichunchanagiri University (ACU) - Admissions, Courses, Colleges, Facilities, and University Information.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
