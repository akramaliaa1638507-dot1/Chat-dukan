import type { Metadata } from "next";
import { LegalPage } from "../legal-page";
import type { LegalSection } from "../legal-page";

export const metadata: Metadata = { title: "ChatDukan Terms and Conditions" };

const SECTIONS: readonly LegalSection[] = [
  {
    heading: "The service",
    points: [
      "ChatDukan helps merchants sell through chat and manage orders. CashFlow keeps records of a merchant's money.",
      "ChatDukan is not a bank or a payment company. We do not hold your money or your customers' money. Records and screenshots are not proof that money arrived.",
    ],
  },
  {
    heading: "Your responsibilities",
    points: [
      "Give true information, keep your sign-in safe, and control what your staff can do.",
      "Sell only lawful goods, follow tax and consumer laws, and have permission before messaging people.",
      "Follow the rules of the platforms you connect, such as WhatsApp.",
      "Check your own books with an accountant; CashFlow reports are not tax or financial advice.",
    ],
  },
  {
    heading: "AI features",
    points: ["AI replies and suggestions can be wrong. Set limits, check important actions and correct mistakes."],
  },
  {
    heading: "Plans and payment",
    points: [
      "Some features need a paid plan or have usage limits. Prices are shown before you pay.",
      "A CashFlow only trial lasts 14 days. After it the records can be read but not added to.",
      "Refund rules for plan fees: to be decided before paid plans open.",
    ],
  },
  {
    heading: "Stopping and changes",
    points: [
      "You may stop using the service and delete your account. We may suspend an account that breaks these terms or puts others at risk.",
      "The service is provided as it is; as far as the law allows, we are not liable for indirect loss.",
      "We may update these terms and will say when they changed. Governing law and contact address: to be added before launch.",
    ],
  },
];

export default function TermsPage() {
  return <LegalPage title="Terms and Conditions" sections={SECTIONS} />;
}
