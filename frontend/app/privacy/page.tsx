import type { Metadata } from "next";
import { LegalPage } from "../legal-page";
import type { LegalSection } from "../legal-page";

export const metadata: Metadata = { title: "ChatDukan Privacy Policy" };

const SECTIONS: readonly LegalSection[] = [
  {
    heading: "Who this covers",
    points: [
      "Merchants who use ChatDukan and CashFlow, and their staff.",
      "Customers who write to or order from a shop that uses ChatDukan. The shop decides why their data is used; we process it for the shop.",
    ],
  },
  {
    heading: "What we keep",
    points: [
      "Account: email address, sign-in and security settings. With Google sign-in we receive your basic Google profile and email.",
      "Shop data: products, stock, orders, deliveries, refunds, settings and money records.",
      "Customer data a shop handles: names, phone numbers, addresses, messages, pictures or voice notes, and payment screenshots.",
      "Technical data needed to run and protect the service, such as logs of requests and errors.",
    ],
  },
  {
    heading: "Who else processes it",
    points: [
      "Hosting and database providers (for example Vercel and Supabase).",
      "AI providers (OpenAI, Anthropic or Google), when the AI features of a shop are on.",
      "Messaging, courier, payment and shop platforms that a merchant connects, such as WhatsApp.",
      "These may process data outside your country. We do not sell personal data.",
    ],
  },
  {
    heading: "Your choices",
    points: [
      "You can ask for a copy or for deletion. Account deletion: open /delete-account.",
      "Customers of a shop should ask that shop first; we help the shop answer.",
      "Some records may have to be kept where the law requires it.",
    ],
  },
  {
    heading: "Protection",
    points: [
      "Each shop's data is separated in the database, connections are encrypted, and two-step verification is available.",
      "No system is perfectly safe. Contact address for privacy questions: to be added before launch.",
    ],
  },
];

export default function PrivacyPage() {
  return <LegalPage title="Privacy Policy" sections={SECTIONS} />;
}
