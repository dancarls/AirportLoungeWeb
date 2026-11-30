import NextAuth from 'next-auth'
import Credentials from 'next-auth/providers/credentials'
import { findAccountByEmail } from '@/lib/users'
import { verifyPassword } from '@/lib/password'
import '@/lib/auth-types'

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  secret: process.env.AUTH_SECRET,
  session: { strategy: 'jwt' },
  pages: { signIn: '/auth/login' },
  providers: [
    Credentials({
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials) {
        const email = typeof credentials?.email === 'string' ? credentials.email : ''
        const password = typeof credentials?.password === 'string' ? credentials.password : ''
        if (!email || !password) return null
        const account = await findAccountByEmail(email)
        if (!account?.encrypted_password) return null
        const matches = await verifyPassword(password, account.encrypted_password)
        if (!matches) return null
        return {
          id: account.id,
          email: account.email,
          name: account.display_name ?? undefined,
        }
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user?.id) token.sub = user.id
      return token
    },
    session({ session, token }) {
      if (session.user && token.sub) session.user.id = token.sub
      return session
    },
  },
})
