# Krikbuzz Live Development Guidelines

## Project requirements

- Read `PROBLEM_STATEMENT.md` before implementing application work. Its required API contracts and evaluation requirements are authoritative; preserve their exact request and response shapes.
- Build only the implementation step explicitly requested. Do not implement future features early or substitute mock data for required functionality.
- Use the project's chosen stack:
  - Frontend: React, Vite, TypeScript, Redux Toolkit, RTK Query, Tailwind CSS, shadcn/ui, React Router, and Lucide React.
  - Backend: Node.js, Express, TypeScript, PostgreSQL, Prisma, Redis, BullMQ, native WebSockets with `ws`, JWT, bcrypt, Zod, Gemini API, Vitest, and Supertest.
  - Deployment: Docker Compose, AWS EC2, and Nginx.
- Do not add libraries without a clear, necessary reason.
- Do not hardcode secrets or credentials.

## Engineering practices

- Inspect the existing code and relevant project documentation before making changes.
- Keep the architecture modular, readable, and interview-friendly; follow established repository patterns.
- Use strict TypeScript and avoid unnecessary `any` types.
- Keep controllers thin and put business logic in services.
- Avoid unnecessary abstractions and overengineering.
- Preserve existing behavior and directly related API contracts. Make precise changes limited to the requested step.
- Surface errors explicitly; do not silently swallow failures or return success-shaped fallbacks.
- Add meaningful, focused tests for new or corrected business logic.
- Update documentation directly related to the changes.

## Completion checklist

After each implementation step:

1. List created and modified files and explain each file's responsibility.
2. Explain the execution flow and important engineering decisions.
3. Run relevant tests and type checking where possible, and report the results accurately.
4. Provide commands for manual testing.
5. Mention remaining limitations.
6. Suggest a conventional Git commit message; do not commit or push automatically.
7. Provide three interview questions related to the step.
