import { redirect } from "next/navigation";
import { to } from "../_shell/paths";

/**
 * Прежний адрес «Я мастер» (`/register`, v1): ведёт на анкету мастера, как раньше. Заказчику регистрация не нужна —
 * новый номер при входе становится заказчиком.
 */
export default function RegisterPage(): never {
  redirect(to("/register/executor"));
}
