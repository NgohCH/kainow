import type { AnchorHTMLAttributes, ButtonHTMLAttributes } from 'react';
import { buttonClass, type ButtonSize, type ButtonVariant } from './parts.ts';

type Look = { variant?: ButtonVariant; size?: ButtonSize };

/** The one button: main (the one step to take), plain, quiet (underlined text), danger (outlined in red). */
export function Button({ variant, size, className, type = 'button', ...rest }: Look & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type={type} className={buttonClass(variant, size, className)} {...rest} />;
}

/** A link that looks like a plain button. */
export function ButtonLink({ variant = 'link', size, className, ...rest }: Look & AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return <a className={buttonClass(variant, size, className)} {...rest} />;
}
