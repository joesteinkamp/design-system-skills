import * as React from "react";

export const Button = (props: { variant?: string }) => {
  return (
    <div onClick={() => undefined} style={{ color: "#ff0000", marginTop: "10px", outline: "none" }}>
      <img src="/example.png" />
      {props.variant === "error" ? "Bad" : "Good"}
    </div>
  );
};
