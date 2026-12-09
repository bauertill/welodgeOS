import Link from "next/link";

import { auth } from "~/server/auth";

export const metadata = { title: "Sign in", robots: { index: false, follow: false } };

/**
 * Where a hand-sent sign-in link lands (doc §2.5). It only shows a button: the key is used when the
 * person clicks it, not when a chat app opens the link to make a preview.
 */
export default async function SignInLinkPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const email = typeof params.email === "string" ? params.email : "";
  const token = typeof params.token === "string" ? params.token : "";
  const session = await auth();
  const go = `/api/auth/callback/resend?${new URLSearchParams({ callbackUrl: "/", token, email })}`;

  return (
    <div className="mx-auto max-w-sm py-12">
      <h1 className="text-ink-900 text-2xl font-semibold">Sign in to We Lodge OS</h1>
      {!email || !token ? (
        <p className="text-ink-500 mt-3 text-sm font-light">
          This link is incomplete. Ask the colleague who sent it for a new one, or{" "}
          <Link href="/signin" className="text-brand-700 underline">
            sign in here
          </Link>
          .
        </p>
      ) : session?.user ? (
        <p className="mt-6 rounded-xl border border-[#db4b68]/30 bg-[#db4b68]/10 px-4 py-3 text-sm text-[#c03654]">
          You are already signed in as {session.user.email}. This link is for {email}: open it in a private window, or sign out first. It has not been used.
        </p>
      ) : (
        <>
          <p className="text-ink-500 mt-3 text-sm font-light">
            You are signing in as <strong className="text-ink-900 font-medium">{email}</strong>. The link works once; after that, sign in with{" "}
            <em>Email me a sign-in link</em>.
          </p>
          <a
            href={go}
            className="bg-brand-400 hover:bg-brand-500 mt-8 block rounded-full px-7 py-3.5 text-center text-[13px] font-light text-white transition-colors"
          >
            Sign in
          </a>
        </>
      )}
    </div>
  );
}
