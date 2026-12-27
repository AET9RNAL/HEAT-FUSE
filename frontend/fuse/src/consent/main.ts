import { createApp } from "vue";
import ConsentApp from "./ConsentApp.vue";
import { followAppLanguage } from "../utils/followAppLanguage";
import "./consent.css";

followAppLanguage(window.consentAPI);

createApp(ConsentApp).mount("#consent-app");
