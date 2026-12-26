/** Text in which `**this**` stands out. */
export const Lit = ({
  text,
  className,
}: {
  text: string;
  className: string | ((part: string) => string);
}) =>
  text.split(/\*\*(.+?)\*\*/s).map((part, index) =>
    index % 2 ? (
      <strong
        key={index}
        className={typeof className === "string" ? className : className(part)}
      >
        {part}
      </strong>
    ) : (
      part
    ),
  );
