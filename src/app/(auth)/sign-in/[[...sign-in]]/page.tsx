import { SignIn } from "@clerk/nextjs";

export default function SignInPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-8 bg-canvas px-4 py-12">
      <span className="text-sm font-semibold tracking-tight text-fg">Notestamp</span>
      <SignIn
        appearance={{
          elements: {
            rootBox: "flex w-full max-w-md justify-center",
            formButtonPrimary: "bg-accent hover:bg-accent-hover shadow-none",
          },
        }}
      />
    </div>
  );
}
