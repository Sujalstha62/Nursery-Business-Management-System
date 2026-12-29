"use client";

export function ConfirmSubmitButton({
  children,
  className,
  confirmMessage,
  name,
  value,
}: {
  children: React.ReactNode;
  className: string;
  confirmMessage: string;
  name?: string;
  value?: string;
}) {
  return (
    <button
      type="submit"
      name={name}
      value={value}
      className={className}
      onClick={(event) => {
        if (!window.confirm(confirmMessage)) event.preventDefault();
      }}
    >
      {children}
    </button>
  );
}
