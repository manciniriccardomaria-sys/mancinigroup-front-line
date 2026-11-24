/// <reference types="vite/client" />

import logo from '../assets/mancinigroup-allianz-bianco.svg';

export default function BrandLogo({ className }: { className: string }) {
  return <img src={logo} alt="ManciniGroup Allianz" width={1272} height={227}
    className={`block h-auto shrink-0 ${className}`} />;
}
