import type { SVGProps } from "react";

export function EntityIcon({
  size = 20,
  strokeWidth = 2,
  color = "currentColor",
  className,
  ...props
}: SVGProps<SVGSVGElement> & {
  size?: number | string;
  strokeWidth?: number | string;
  color?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <path
        d="M10.0019 8.33126H10.0103M10.0019 11.6649H10.0103M10.0019 4.99766H10.0103M13.3349 8.33126H13.3433M13.3349 11.6649H13.3433M13.3349 4.99766H13.3433M6.66894 8.33126H6.67727M6.66894 11.6649H6.67727M6.66894 4.99766H6.67727M7.50219 18.3321V15.8319C7.50219 15.6108 7.58998 15.3989 7.74624 15.2426C7.90251 15.0863 8.11445 14.9985 8.33544 14.9985H11.6684C11.8894 14.9985 12.1014 15.0863 12.2576 15.2426C12.4139 15.3989 12.5017 15.6108 12.5017 15.8319V18.3321M5.00244 1.66406H15.0014C15.9218 1.66406 16.6679 2.41031 16.6679 3.33086V16.6653C16.6679 17.5858 15.9218 18.3321 15.0014 18.3321H5.00244C4.08205 18.3321 3.33594 17.5858 3.33594 16.6653V3.33086C3.33594 2.41031 4.08205 1.66406 5.00244 1.66406Z"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeDasharray="none"
        style={{ strokeDasharray: "none" }}
      />
    </svg>
  );
}

export function AddressesIcon({
  size = 20,
  strokeWidth = 2,
  color = "currentColor",
  className,
  ...props
}: SVGProps<SVGSVGElement> & {
  size?: number | string;
  strokeWidth?: number | string;
  color?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <path
        d="M12.5 4.80187C12.2414 4.80187 11.9863 4.74169 11.755 4.62609L8.245 2.87109C8.01367 2.75549 7.75861 2.69531 7.5 2.69531M12.5 4.80187C12.7586 4.80187 13.0137 4.74169 13.245 4.62609L16.2942 3.10109C16.4213 3.03756 16.5626 3.0076 16.7046 3.01406C16.8466 3.02053 16.9845 3.0632 17.1054 3.13803C17.2262 3.21286 17.3259 3.31735 17.395 3.44157C17.4641 3.5658 17.5002 3.70562 17.5 3.84776V14.4844C17.4999 14.6391 17.4568 14.7908 17.3754 14.9224C17.294 15.0539 17.1776 15.1603 17.0392 15.2294L13.245 17.1269C13.0137 17.2425 12.7586 17.3027 12.5 17.3027C12.2414 17.3027 11.9863 17.2425 11.755 17.1269L8.245 15.3719C8.01367 15.2563 7.75861 15.1961 7.5 15.1961C7.24139 15.1961 6.98634 15.2563 6.755 15.3719L3.70584 16.8969C3.57863 16.9605 3.43727 16.9904 3.29522 16.9839C3.15316 16.9774 3.01513 16.9347 2.89427 16.8598C2.7734 16.7848 2.67372 16.6802 2.60471 16.5559C2.5357 16.4316 2.49965 16.2916 2.5 16.1494V5.51359C2.50009 5.35887 2.54324 5.20723 2.62463 5.07565C2.70602 4.94407 2.82244 4.83775 2.96084 4.76859L6.755 2.87109C6.98634 2.75549 7.24139 2.69531 7.5 2.69531M12.5 4.80187L12.5 17.3014M7.5 2.69531L7.5 15.1953"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeDasharray="none"
        style={{ strokeDasharray: "none" }}
      />
    </svg>
  );
}

export function UploadCloudIcon({
  size = 24,
  strokeWidth = 2,
  color = "#4B5563",
  className,
  ...props
}: SVGProps<SVGSVGElement> & {
  size?: number | string;
  strokeWidth?: number | string;
  color?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <path
        d="M12.0043 12.9974V20.9976M16.0041 16.9975L12.0043 12.9974L8.00455 16.9975M4.00511 14.8967C3.26219 14.1376 2.70175 13.2193 2.36624 12.2115C2.03072 11.2037 1.92893 10.1328 2.06858 9.07981C2.20823 8.02684 2.58565 7.01945 3.17225 6.13396C3.75886 5.24847 4.53926 4.50809 5.45436 3.96891C6.36946 3.42973 7.39525 3.10589 8.45403 3.02191C9.51281 2.93794 10.5768 3.09603 11.5655 3.48421C12.5541 3.87239 13.4414 4.48049 14.1603 5.26244C14.8791 6.04439 15.4106 6.97968 15.7145 7.99748H17.5044C18.4698 7.99737 19.4097 8.30781 20.1852 8.88295C20.9607 9.45808 21.5306 10.2674 21.8109 11.1914C22.0911 12.1154 22.0668 13.105 21.7414 14.014C21.4161 14.9231 20.807 15.7034 20.0042 16.2397"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeDasharray="none"
        style={{ strokeDasharray: "none" }}
      />
    </svg>
  );
}
