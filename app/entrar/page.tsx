import { PRODUCT } from '../../lib/brand.ts';
import { Login } from './Login.tsx';

export default function Page() {
  return <main className="login"><h1>{PRODUCT}</h1><Login /></main>;
}
