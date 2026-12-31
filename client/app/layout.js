import "./globals.css";

export const metadata = {
  title: "DocChat — Chat with your documents",
  description: "Private, source-grounded answers from your own documents.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
