import type { Metadata } from 'next';
import { Instrument_Sans, JetBrains_Mono } from 'next/font/google';
import Link from 'next/link';
import { Layout, Navbar, ThemeSwitch } from 'nextra-theme-docs';
import { Head } from 'nextra/components';
import { getPageMap } from 'nextra/page-map';

import 'nextra-theme-docs/style.css';
import './globals.css';

const sans = Instrument_Sans({ subsets: ['latin'], variable: '--font-sans' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-code' });

const description =
  'Generate a typed TypeScript axios client from Swagger 2.0 and OpenAPI 3.0, 3.1 and 3.2, in one file.';

export const metadata: Metadata = {
  metadataBase: new URL('https://swagger-to-typescript-client.vercel.app'),
  title: { default: 'swagger-to-typescript-client', template: '%s | swagger-to-typescript-client' },
  description,
  openGraph: { siteName: 'swagger-to-typescript-client', type: 'website', images: '/banner.jpg' },
  twitter: { card: 'summary_large_image' },
};

const navbar = (
  <Navbar
    logo={
      <span className='logo'>
        <svg viewBox='0 0 24 24' width='22' height='22' aria-hidden='true'>
          <path
            d='M9 4H7.5A2.5 2.5 0 0 0 5 6.5V9.5L3 12l2 2.5v3A2.5 2.5 0 0 0 7.5 20H9M15 4h1.5A2.5 2.5 0 0 1 19 6.5v3L21 12l-2 2.5v3a2.5 2.5 0 0 1-2.5 2.5H15M9.5 12h5'
            fill='none'
            stroke='currentColor'
            strokeWidth='2.2'
            strokeLinecap='round'
            strokeLinejoin='round'
          />
        </svg>
        <span className='logo-name'>swagger-to-typescript-client</span>
      </span>
    }
    projectLink='https://github.com/meabed/swagger-to-typescript-client'
  >
    <span className='nav-links'>
      <Link href='/quick-start'>Docs</Link>
      <Link href='/playground'>Playground</Link>
      <Link href='/examples'>Examples</Link>
      <Link href='/openapi-support'>OpenAPI support</Link>
    </span>
    <ThemeSwitch lite />
  </Navbar>
);

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang='en' dir='ltr' suppressHydrationWarning className={`${sans.variable} ${mono.variable}`}>
      <Head
        color={{ hue: 160, saturation: 70, lightness: { light: 26, dark: 62 } }}
        backgroundColor={{ light: '#fbfdfc', dark: '#0c1411' }}
      >
        <link rel='describedby' type='text/markdown' href='/llms.txt' />
      </Head>
      <body>
        <Layout
          navbar={navbar}
          pageMap={await getPageMap()}
          docsRepositoryBase='https://github.com/meabed/swagger-to-typescript-client/tree/master/website'
          sidebar={{ defaultMenuCollapseLevel: 2 }}
        >
          {children}
        </Layout>
      </body>
    </html>
  );
}
