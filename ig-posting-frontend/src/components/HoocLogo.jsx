import React from "react";

export default function HoocLogo({ className = "w-8 h-8" }) {
  return (
    <div
      className={`${className} rounded-xl bg-white flex items-center justify-center p-1 shadow-lg shrink-0 overflow-hidden`}
    >
      <img
        src="/hooc-logo.png"
        alt="Hooc AI"
        className="w-full h-full object-contain"
      />
    </div>
  );
}
