// the whole page while the session is checked or ended
export function SessionStatus({ children }: { children: string }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background p-6 text-foreground">
      <p role="status" className="text-sm text-muted-foreground">
        {children}
      </p>
    </div>
  );
}
