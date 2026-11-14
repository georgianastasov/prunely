export type Label = 'error' | 'warning';

export interface Finding {
  path: string;
  line?: number;
  label: Label;
  id: string;
  message: string;
}
