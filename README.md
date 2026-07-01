# Todo App

A simple, full-stack todo list application built with **React** on the frontend and **Django** on the backend. It supports creating, viewing, completing, and deleting todos, with a dedicated API layer that handles network errors, timeouts, and request cancellation cleanly.

## Features

- Create new todos through a simple form
- View all todos in a live-updating list
- Mark todos as complete or incomplete
- Delete todos you no longer need
- Optimistic UI updates with automatic rollback if a request fails
- Graceful handling of network failures, timeouts, and slow or out-of-order responses
- In-flight request cancellation when components unmount, to avoid state updates on unmounted UI

## Tech Stack

- **Frontend:** React (functional components, hooks)
- **Backend:** Django (REST API)
- **Styling:** Plain CSS

## Project Structure

```
.
├── src/
│   ├── App.js         # Main UI component: list, form, and todo actions
│   ├── App.css         # Styles
│   └── todoApi.js       # API client: fetch, create, update, delete todos
├── .env                 # Local environment variables (not committed)
└── README.md
```

## Getting Started

### Prerequisites

- Node.js (v18 or later recommended)
- npm or yarn
- A running instance of the Django backend

### Installation

1. Clone the repository:
   ```bash
   git clone <repository-url>
   cd <project-folder>
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

3. Create a `.env` file in the project root and point it at your backend:
   ```
   REACT_APP_API_BASE_URL=http://localhost:8000
   ```
   If this variable is not set, the app defaults to `http://localhost:8000`.

4. Start the development server:
   ```bash
   npm start
   ```
   The app will be available at `http://localhost:3000`.

### Backend Setup

This project expects a Django backend exposing a `/todos` endpoint with support for `GET`, `POST`, `PATCH`, and `DELETE`. At minimum, the `Todo` model should include:

- `id` — unique identifier
- `text` — the todo's content
- `completed` — boolean flag for completion state

If your backend uses Django's default `APPEND_SLASH` behavior, make sure your URL patterns and the `TRAILING_SLASH` setting in `todoApi.js` are consistent, or POST requests may be redirected in a way that drops the request body.

If your backend uses session-based authentication, cookies and CSRF tokens are already handled by the API client. If you're using token or JWT authentication instead, update the header logic in `todoApi.js` accordingly.

## API Overview

| Method | Endpoint      | Description              |
|--------|---------------|---------------------------|
| GET    | `/todos`      | Fetch all todos           |
| POST   | `/todos`      | Create a new todo         |
| PATCH  | `/todos/:id`  | Update an existing todo   |
| DELETE | `/todos/:id`  | Delete a todo             |

---

## How It Works

The app is split into two layers with a clear boundary between them: `todoApi.js` knows *how* to talk to the server, and `App.js` knows *what* to display and *when* to ask for data. Neither needs to know the internals of the other.

### `todoApi.js` — the API layer

This file is the only place in the app that calls `fetch`. Everything else goes through it.

**`buildUrl(path)`**
Converts a path like `"todos"` into a full URL such as `http://localhost:8000/todos/`, adding a trailing slash if `TRAILING_SLASH` is enabled. This matters because Django, by default, redirects `/todos` to `/todos/`, and that redirect can silently break `POST` requests if not handled consistently.

**`getCsrfToken()`**
Django's session authentication expects a CSRF token to be sent back in a request header. That token lives in a cookie called `csrftoken`. This function reads it from `document.cookie` so it can be attached to any request that modifies data.

**`parseJsonSafely(response)`**
Not every response has a JSON body — a `204 No Content` response from a delete, for example, has none. This checks the `Content-Type` header first and only attempts to parse JSON when it's actually present, avoiding crashes on empty responses.

**`request(path, options)` — the core function**
Every other function funnels through this one. It:

1. Starts a timer using `AbortController`. If the server doesn't respond within 10 seconds, the request cancels itself automatically.
2. Accepts an optional `signal` from the calling component, so either a timeout *or* a component unmounting can cancel the request.
3. Adds the CSRF header automatically for any request that isn't a `GET`.
4. Calls `fetch`. If `fetch` itself throws — server unreachable, no internet connection — the error is caught and rethrown as a consistent `TodoApiError`, so callers never deal with raw fetch exceptions.
5. If the response comes back with an error status (404, 500, etc.), it reads the error body and throws a `TodoApiError` with a useful message.
6. On success, it returns the parsed JSON, or `null` for empty responses.

**`fetchTodos`, `createTodo`, `updateTodo`, `deleteTodo`**
Small, purpose-built wrappers around `request`. `createTodo`, for instance, trims the input, rejects it locally if empty, and then calls `request('todos', { method: 'POST', body: { text } })`.

In short: one shared engine (`request`) handles all the error-prone details, and four small functions simply describe *what* to ask for.

### `App.js` — the UI layer

This file manages state and rendering only. It never calls `fetch` directly.

**State**
- `todos` — the list currently displayed
- `newTodoText` — the current value of the input field
- `isLoading` — true while the initial list is loading
- `isSubmitting` — true while a new todo is being created
- `pendingIds` — a set of todo IDs currently being updated or deleted, so only that row is disabled rather than the whole page
- `error` — a message shown if something fails

**`loadTodos(signal)`**
Fetches the todo list and stores it in state. Each call is tagged with an incrementing request ID. If two calls happen to overlap, only the most recent one is allowed to update state — this prevents an older, slower response from overwriting newer data that already arrived.

**Loading on mount**
```js
useEffect(() => {
  const controller = new AbortController();
  loadTodos(controller.signal);
  return () => controller.abort();
}, [loadTodos]);
```
On first render, this fetches the todo list. If the component unmounts before the request finishes, `controller.abort()` cancels it, preventing React's "state update on an unmounted component" warning.

**`handleSubmit(event)`**
Handles form submission: prevents the default page reload, calls `createTodo`, clears the input, and re-fetches the full list so the UI reflects exactly what the server holds.

**`handleToggleComplete(todo)` and `handleDelete(todo)`**
Both use an **optimistic update** pattern:
1. Update the UI immediately, as if the request already succeeded.
2. Send the actual request to the server in the background.
3. If the request fails, revert to the previous state and display an error.

This makes interactions feel instant rather than waiting on a round trip, while still staying correct if the server rejects the change.

**Rendering**
The JSX simply reflects state: a loading message, an error banner, or the list itself. Each row's checkbox and delete button are disabled while that specific todo is in `pendingIds`, preventing duplicate requests from a double click.

### Request Flow Summary

```
User action (click / type)
        ↓
App.js handler (e.g. handleDelete)
        ↓
todoApi.js function (e.g. deleteTodo)
        ↓
request() — adds headers, handles errors and timeouts
        ↓
fetch() → Django backend
        ↓
Response parsed and returned
        ↓
App.js updates state → UI re-renders
```

## Error Handling

The API client distinguishes between different kinds of failures:

- **Network errors** — server unreachable, offline, DNS failure
- **Timeouts** — no response within the configured limit
- **HTTP errors** — non-2xx responses from the server

Each surfaces as a `TodoApiError` with a status code and message, allowing the UI to show a clear, consistent error instead of an unhandled exception.

## Available Scripts

- `npm start` — runs the app in development mode
- `npm run build` — builds the app for production
- `npm test` — runs the test suite (if configured)

## Contributing

Contributions, bug reports, and suggestions are welcome. Please open an issue or submit a pull request describing the change you'd like to make.

## License

This project is available under the MIT License. See the `LICENSE` file for details.
