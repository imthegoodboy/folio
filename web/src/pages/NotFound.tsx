import { useLocation } from "react-router-dom";
import { ButtonLink } from "../components/Button";
import { usePageTitle } from "../components/PageHeader";

export function NotFound() {
  usePageTitle("Page not found");
  const { pathname } = useLocation();
  return (
    <div className="container page notfound">
      <p className="notfound__code" aria-hidden>
        404
      </p>
      <h1 className="notfound__title">This page does not exist</h1>
      <p className="notfound__text">
        Nothing is at <span className="mono">{pathname}</span>. If you followed a link to a listing or a file, check that it was copied in full.
      </p>
      <div className="notfound__actions">
        <ButtonLink to="/" icon="arrowLeft">
          Back to Folio
        </ButtonLink>
        <ButtonLink to="/explore" variant="secondary">
          Explore files
        </ButtonLink>
      </div>
    </div>
  );
}

export default NotFound;
