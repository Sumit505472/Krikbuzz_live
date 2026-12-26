import { UpdateNotice } from "./pwa/UpdateNotice";
import React from "react";
import ReactDOM from "react-dom/client";
import { Provider } from "react-redux";
import { BrowserRouter } from "react-router-dom";
import { store } from "./app/store";
import App from "./App";
import "./index.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Provider store={store}>
      <BrowserRouter>
        <App />
        {import.meta.env.PROD && <UpdateNotice />}
      </BrowserRouter>
    </Provider>
  </React.StrictMode>,
);
