import { PRODUCT_NAME } from "@chatdukan/shared";
import type { Metadata } from "next";

/**
 * Phase 164: the public page that tells a person how to delete their account (the stores ask for a web address for this). No sign-in, no script,
 * nothing from the database: plain text in English and Urdu. The wording follows docs/13 (14 day wait, 7 years for orders and payments).
 */
export const metadata: Metadata = { title: `${PRODUCT_NAME}: delete your account` };

export default function DeleteAccountPage() {
  return (
    <main className="mx-auto max-w-2xl p-8 text-sm leading-6">
      <section>
        <h1 className="text-2xl font-semibold">Delete your {PRODUCT_NAME} account</h1>
        <ol className="mt-4 list-decimal ps-5">
          <li>Open the {PRODUCT_NAME} app or the website and sign in.</li>
          <li>Go to Account and choose Delete my account.</li>
          <li>
            Choose what happens to each shop you own alone: give it to another member, or close it.
          </li>
          <li>
            Enter your two-step code and type DELETE. You need two-step verification turned on to do
            this.
          </li>
        </ol>
        <p className="mt-4">
          Your account is deleted after 14 days. Until then you can sign in and choose Keep my
          account to cancel.
        </p>
        <p className="mt-2">
          Erased: your name, language, assistant chats and sign-in. Kept by law for 7 years: orders,
          payments and refunds. They no longer carry your name.
        </p>
      </section>
      <section dir="rtl" lang="ur" className="mt-10">
        <h2 className="text-2xl font-semibold">اپنا {PRODUCT_NAME} اکاؤنٹ ڈیلیٹ کریں</h2>
        <ol className="mt-4 list-decimal pe-5">
          <li>{PRODUCT_NAME} ایپ یا ویب سائٹ کھولیں اور سائن ان کریں۔</li>
          <li>اکاؤنٹ میں جا کر &quot;میرا اکاؤنٹ ڈیلیٹ کریں&quot; چنیں۔</li>
          <li>
            جن شاپس کے آپ اکیلے مالک ہیں ان کا فیصلہ کریں: کسی اور ممبر کو دے دیں یا بند کر دیں۔
          </li>
          <li>
            اپنا دو مرحلہ کوڈ لکھیں اور DELETE ٹائپ کریں۔ اس کے لیے دو مرحلہ تصدیق آن ہونا ضروری ہے۔
          </li>
        </ol>
        <p className="mt-4">
          آپ کا اکاؤنٹ 14 دن بعد ڈیلیٹ ہو گا۔ تب تک آپ سائن ان کر کے &quot;میرا اکاؤنٹ رکھیں&quot;
          چن سکتے ہیں۔
        </p>
        <p className="mt-2">
          مٹ جائے گا: آپ کا نام، زبان، اسسٹنٹ کی چیٹس اور سائن ان۔ قانون کے مطابق 7 سال محفوظ رہے
          گا: آرڈرز، ادائیگیاں اور ریفنڈز۔ ان پر آپ کا نام نہیں رہے گا۔
        </p>
      </section>
    </main>
  );
}
