// search-bridge.js — 把 search.js（ES module）的搜索工具交给其他程式用 · Makes search.js tools available to the other scripts
// 一定要排在其他 js/ 程式前面载入（index.html 里的顺序）。
import { loadPinyin, buildIndex, search, highlight, noteSnippet } from "../search.js?v=2";
Object.assign(window, { loadPinyin, buildIndex, fuzzySearch: search, highlight, noteSnippet });
