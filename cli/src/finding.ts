export type Label = 'error' | 'warning';

export interface Finding {
  path: string;
  line?: number;
  label: Label;
  id: string;
  message: string;
}

export function quote(text: string): string {
  return `"${text.length > 60 ? `${text.slice(0, 57)}...` : text}"`;
}
